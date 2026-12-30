<#
.SYNOPSIS
    Empaqueta WinOs-linux como archivo .zip instalable en GNOME Shell dentro de dist/.
.DESCRIPTION
    Valida formato UTF-8 sin BOM + LF, compila el esquema GSettings con
    glib-compile-schemas --strict (localmente si existe, o via SSH en winos-vm),
    y genera un .zip POSIX (rutas con '/') en dist/<uuid>-v<version>.zip con
    unicamente los archivos de ejecucion de la extension.
.NOTES
    Compatible con Windows PowerShell 5.1 (sin operadores exclusivos de PowerShell 7+).
#>
[CmdletBinding()]
param(
    [string]$SshHost = 'winos-vm',
    [string]$OutputDir = 'dist',
    [switch]$SkipRemoteSchemaCompile
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Test-LinuxTextFormat {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ProjectRoot,
        [Parameter(Mandatory = $true)]
        [string[]]$RelativePaths
    )

    $issues = New-Object System.Collections.Generic.List[string]
    foreach ($relPath in $RelativePaths) {
        $fullPath = Join-Path $ProjectRoot $relPath
        if (-not (Test-Path -LiteralPath $fullPath -PathType Leaf)) {
            $issues.Add("Falta archivo requerido: $relPath")
            continue
        }

        $bytes = [System.IO.File]::ReadAllBytes($fullPath)
        if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
            $issues.Add("Contiene BOM UTF-8 (debe ser UTF-8 sin BOM): $relPath")
        }

        for ($i = 0; $i -lt $bytes.Length; $i++) {
            if ($bytes[$i] -eq 0x0D) {
                $issues.Add("Contiene saltos de linea CRLF (debe ser LF): $relPath")
                break
            }
        }
    }

    if ($issues.Count -gt 0) {
        throw ("Errores de formato en archivos para Linux:" + [Environment]::NewLine + ($issues.ToArray() -join [Environment]::NewLine))
    }
}

function Compile-SchemaStrict {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SchemaXmlPath,
        [Parameter(Mandatory = $true)]
        [string]$TargetSchemaDir,
        [Parameter(Mandatory = $true)]
        [string]$TargetHost,
        [bool]$AllowRemote
    )

    $localCompiler = Get-Command 'glib-compile-schemas' -ErrorAction SilentlyContinue
    if ($null -ne $localCompiler -and -not [string]::IsNullOrWhiteSpace($localCompiler.Source)) {
        Write-Host "[2/4] Compilando esquema localmente con $($localCompiler.Source) --strict..." -ForegroundColor Cyan
        & $localCompiler.Source '--strict' $TargetSchemaDir
        if ($LASTEXITCODE -ne 0) {
            throw "glib-compile-schemas --strict fallo con codigo $LASTEXITCODE."
        }
        return
    }

    if (-not $AllowRemote) {
        throw 'No se encontro glib-compile-schemas local y se paso -SkipRemoteSchemaCompile.'
    }

    Write-Host "[2/4] Compilando esquema con glib-compile-schemas --strict en '$TargetHost' por SSH..." -ForegroundColor Cyan
    $remoteId = [System.Guid]::NewGuid().ToString('N')
    $remoteDir = "/tmp/winos-schema-$remoteId"
    $schemaName = Split-Path -Leaf $SchemaXmlPath
    $remoteXml = "$remoteDir/$schemaName"
    $remoteCompiled = "$remoteDir/gschemas.compiled"
    $localCompiled = Join-Path $TargetSchemaDir 'gschemas.compiled'

    try {
        & ssh.exe $TargetHost "mkdir -p $remoteDir"
        if ($LASTEXITCODE -ne 0) {
            throw "No se pudo crear directorio temporal en '$TargetHost'."
        }

        & scp.exe -q $SchemaXmlPath "${TargetHost}:${remoteXml}"
        if ($LASTEXITCODE -ne 0) {
            throw "No se pudo copiar $schemaName a '$TargetHost'."
        }

        & ssh.exe $TargetHost "/usr/bin/glib-compile-schemas --strict $remoteDir"
        if ($LASTEXITCODE -ne 0) {
            throw "glib-compile-schemas --strict fallo en '$TargetHost' (codigo $LASTEXITCODE)."
        }

        & scp.exe -q "${TargetHost}:${remoteCompiled}" $localCompiled
        if ($LASTEXITCODE -ne 0) {
            throw "No se pudo descargar gschemas.compiled desde '$TargetHost'."
        }
    } finally {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & ssh.exe $TargetHost "rm -rf $remoteDir" 2>$null | Out-Null
        } catch {
            # Ignorar error de limpieza remota
        } finally {
            $ErrorActionPreference = $prevPref
        }
    }

    if (-not (Test-Path -LiteralPath $localCompiled -PathType Leaf)) {
        throw 'No se genero schemas/gschemas.compiled.'
    }
}

function New-PosixZipFromDirectory {
    param(
        [Parameter(Mandatory = $true)]
        [string]$SourceDir,
        [Parameter(Mandatory = $true)]
        [string]$DestinationZip
    )

    if (Test-Path -LiteralPath $DestinationZip -PathType Leaf) {
        Remove-Item -LiteralPath $DestinationZip -Force
    }

    $destParent = Split-Path -Parent $DestinationZip
    if (-not (Test-Path -LiteralPath $destParent -PathType Container)) {
        [void](New-Item -ItemType Directory -Path $destParent -Force)
    }

    $normalizedRoot = $SourceDir.TrimEnd('\', '/')
    $files = Get-ChildItem -LiteralPath $normalizedRoot -Recurse -File | Sort-Object -Property FullName

    $zipStream = [System.IO.File]::Open($DestinationZip, [System.IO.FileMode]::Create)
    try {
        $archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create, $false)
        try {
            foreach ($file in $files) {
                $rel = $file.FullName.Substring($normalizedRoot.Length + 1).Replace('\', '/')
                [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $archive,
                    $file.FullName,
                    $rel,
                    [System.IO.Compression.CompressionLevel]::Optimal
                )
            }
        } finally {
            $archive.Dispose()
        }
    } finally {
        $zipStream.Dispose()
    }
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir

$metadataPath = Join-Path $projectRoot 'metadata.json'
if (-not (Test-Path -LiteralPath $metadataPath -PathType Leaf)) {
    throw "No se encontro metadata.json en $projectRoot"
}

$metadataRaw = [System.IO.File]::ReadAllText($metadataPath, (New-Object System.Text.UTF8Encoding($false)))
$metadata = $metadataRaw | ConvertFrom-Json
$uuid = [string]$metadata.uuid
$versionName = [string]$metadata.'version-name'

if ([string]::IsNullOrWhiteSpace($uuid) -or [string]::IsNullOrWhiteSpace($versionName)) {
    throw 'metadata.json debe definir "uuid" y "version-name".'
}

$schemaRelPath = 'schemas/org.gnome.shell.extensions.winos-linux.gschema.xml'
$requiredFiles = @(
    'metadata.json',
    'extension.js',
    'prefs.js',
    'stylesheet.css',
    $schemaRelPath
)

$textFilesToCheck = New-Object System.Collections.Generic.List[string]
foreach ($req in $requiredFiles) {
    $textFilesToCheck.Add($req)
}

$srcDir = Join-Path $projectRoot 'src'
if (Test-Path -LiteralPath $srcDir -PathType Container) {
    $srcFiles = Get-ChildItem -LiteralPath $srcDir -Recurse -File
    foreach ($sf in $srcFiles) {
        $rel = $sf.FullName.Substring($projectRoot.Length + 1).Replace('\', '/')
        if ($rel.EndsWith('.js') -or $rel.EndsWith('.css') -or $rel.EndsWith('.json') -or $rel.EndsWith('.xml')) {
            $textFilesToCheck.Add($rel)
        }
    }
}

Write-Host "[1/4] Validando archivos de ejecucion para $uuid v$versionName (UTF-8 sin BOM + LF)..." -ForegroundColor Cyan
Test-LinuxTextFormat -ProjectRoot $projectRoot -RelativePaths $textFilesToCheck.ToArray()

$stageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("winos-pkg-" + [System.Guid]::NewGuid().ToString('N'))
try {
    [void](New-Item -ItemType Directory -Path (Join-Path $stageDir 'schemas') -Force)

    Copy-Item -LiteralPath (Join-Path $projectRoot 'metadata.json') -Destination $stageDir
    Copy-Item -LiteralPath (Join-Path $projectRoot 'extension.js') -Destination $stageDir
    Copy-Item -LiteralPath (Join-Path $projectRoot 'prefs.js') -Destination $stageDir
    Copy-Item -LiteralPath (Join-Path $projectRoot 'stylesheet.css') -Destination $stageDir
    Copy-Item -LiteralPath (Join-Path $projectRoot $schemaRelPath) -Destination (Join-Path $stageDir 'schemas')

    foreach ($optDir in @('src', 'locale', 'icons', 'assets')) {
        $fullOpt = Join-Path $projectRoot $optDir
        if (Test-Path -LiteralPath $fullOpt -PathType Container) {
            Copy-Item -LiteralPath $fullOpt -Destination $stageDir -Recurse
        }
    }

    Compile-SchemaStrict `
        -SchemaXmlPath (Join-Path $projectRoot $schemaRelPath) `
        -TargetSchemaDir (Join-Path $stageDir 'schemas') `
        -TargetHost $SshHost `
        -AllowRemote (-not $SkipRemoteSchemaCompile.IsPresent)

    $resolvedOutDir = $OutputDir
    if (-not [System.IO.Path]::IsPathRooted($resolvedOutDir)) {
        $resolvedOutDir = Join-Path $projectRoot $OutputDir
    }
    $zipName = "$uuid-v$versionName.zip"
    $zipPath = Join-Path $resolvedOutDir $zipName

    Write-Host "[3/4] Creando paquete POSIX: $zipPath..." -ForegroundColor Cyan
    New-PosixZipFromDirectory -SourceDir $stageDir -DestinationZip $zipPath

    Write-Host '[4/4] Verificando contenido del paquete...' -ForegroundColor Cyan
    $readZip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        $entryNames = New-Object System.Collections.Generic.List[string]
        foreach ($entry in $readZip.Entries) {
            if ($entry.FullName.Contains('\')) {
                throw "Entrada con barra invertida detectada en zip: $($entry.FullName)"
            }
            $entryNames.Add($entry.FullName)
        }
        Write-Host ("Total de archivos empaquetados: " + $entryNames.Count) -ForegroundColor Green
        foreach ($name in $entryNames) {
            Write-Host "  - $name"
        }
    } finally {
        $readZip.Dispose()
    }

    $hash = Get-FileHash -LiteralPath $zipPath -Algorithm SHA256
    $info = Get-Item -LiteralPath $zipPath
    Write-Host ''
    Write-Host "Paquete listo: $($info.FullName)" -ForegroundColor Green
    Write-Host ("Tamano: {0:N1} KB | SHA256: {1}" -f ($info.Length / 1KB), $hash.Hash) -ForegroundColor Green
} finally {
    if (Test-Path -LiteralPath $stageDir -PathType Container) {
        Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
