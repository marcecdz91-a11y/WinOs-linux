<#
.SYNOPSIS
    Sincroniza WinOs-linux con la VM Ubuntu (winos-vm) por SSH (tar/scp), compila
    el esquema GSettings de forma estricta, instala en ~/.local, revisa journalctl
    y permite tomar capturas opcionales con VBoxManage en build\scratch\.
.NOTES
    Compatible con Windows PowerShell 5.1 (sin operadores exclusivos de PowerShell 7+).
#>
[CmdletBinding()]
param(
    [string]$SshHost = 'winos-vm',
    [string]$VmName = 'WinOs-linux',
    [string]$Uuid = 'winos-linux@marcecdz91-a11y.github.io',
    [switch]$Enable,
    [switch]$OpenPrefs,
    [switch]$Screenshot,
    [string]$ScreenshotName = 'winos-linux-capture',
    [int]$ScreenshotDelaySeconds = 2,
    [int]$JournalLines = 40,
    [switch]$SkipJournal
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Resolve-VBoxManagePath {
    $candidates = New-Object System.Collections.Generic.List[string]

    # 1. Ruta confirmada del entorno (respetando 'vitualbox' sin la 'r')
    $candidates.Add('C:\Users\marce\Documents\vitualbox\VBoxManage.exe')

    # 2. Variable de entorno oficial del instalador MSI de VirtualBox
    if (-not [string]::IsNullOrWhiteSpace($env:VBOX_MSI_INSTALL_PATH)) {
        $candidates.Add((Join-Path $env:VBOX_MSI_INSTALL_PATH 'VBoxManage.exe'))
    }

    # 3. Registro de Windows (64 bits y WOW6432Node)
    $regPaths = @(
        'HKLM:\SOFTWARE\Oracle\VirtualBox',
        'HKLM:\SOFTWARE\WOW6432Node\Oracle\VirtualBox'
    )
    foreach ($regPath in $regPaths) {
        if (Test-Path -LiteralPath $regPath) {
            try {
                $props = Get-ItemProperty -LiteralPath $regPath -ErrorAction Stop
                if ($null -ne $props.InstallDir -and -not [string]::IsNullOrWhiteSpace($props.InstallDir)) {
                    $candidates.Add((Join-Path $props.InstallDir 'VBoxManage.exe'))
                }
            } catch {
                # Continuar con los siguientes fallbacks
            }
        }
    }

    # 4. Procesos activos VirtualBox / VirtualBoxVM
    $vboxProcs = Get-Process -Name 'VirtualBox', 'VirtualBoxVM' -ErrorAction SilentlyContinue
    if ($null -ne $vboxProcs) {
        foreach ($proc in $vboxProcs) {
            try {
                if (-not [string]::IsNullOrWhiteSpace($proc.Path)) {
                    $procDir = Split-Path -Parent $proc.Path
                    if (-not [string]::IsNullOrWhiteSpace($procDir)) {
                        $candidates.Add((Join-Path $procDir 'VBoxManage.exe'))
                    }
                }
            } catch {
                # Ignorar si el proceso no expone ruta
            }
        }
    }

    # 5. PATH del sistema y ubicacion predeterminada
    $cmd = Get-Command 'VBoxManage.exe' -ErrorAction SilentlyContinue
    if ($null -ne $cmd -and -not [string]::IsNullOrWhiteSpace($cmd.Source)) {
        $candidates.Add($cmd.Source)
    }
    $candidates.Add('C:\Program Files\Oracle\VirtualBox\VBoxManage.exe')

    foreach ($candidate in $candidates) {
        if (-not [string]::IsNullOrWhiteSpace($candidate) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return $candidate
        }
    }

    throw 'No se pudo localizar VBoxManage.exe en la ruta principal ni en los fallbacks dinamicos.'
}

function Test-LinuxFileFormatting {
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
        $details = ($issues.ToArray() -join [Environment]::NewLine)
        throw ("Se detectaron problemas de formato en archivos para Linux:" + [Environment]::NewLine + $details)
    }
}

function Invoke-RemoteBash {
    param(
        [Parameter(Mandatory = $true)]
        [string]$TargetHost,
        [Parameter(Mandatory = $true)]
        [string]$ScriptContent
    )

    $lfScript = $ScriptContent -replace "`r`n", "`n"
    if (-not $lfScript.EndsWith("`n")) {
        $lfScript = $lfScript + "`n"
    }

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'ssh.exe'
    $psi.Arguments = "$TargetHost bash -s"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $psi.StandardErrorEncoding = New-Object System.Text.UTF8Encoding($false)

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $stdinWriter = New-Object System.IO.StreamWriter($proc.StandardInput.BaseStream, $utf8NoBom)
    $stdinWriter.Write($lfScript)
    $stdinWriter.Flush()
    $stdinWriter.Close()

    $stdoutTask = $proc.StandardOutput.ReadToEndAsync()
    $stderrTask = $proc.StandardError.ReadToEndAsync()
    $proc.WaitForExit()

    $stdout = $stdoutTask.GetAwaiter().GetResult()
    $stderr = $stderrTask.GetAwaiter().GetResult()

    if (-not [string]::IsNullOrEmpty($stdout)) {
        Write-Host $stdout.TrimEnd()
    }
    if (-not [string]::IsNullOrEmpty($stderr)) {
        Write-Host $stderr.TrimEnd() -ForegroundColor Yellow
    }

    if ($proc.ExitCode -ne 0) {
        throw "Error ejecutando comando remoto en '$TargetHost' (codigo de salida $($proc.ExitCode))."
    }
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$scratchDir = Join-Path $projectRoot 'build\scratch'

$payloadFiles = @(
    'metadata.json',
    'extension.js',
    'prefs.js',
    'stylesheet.css',
    'schemas/org.gnome.shell.extensions.winos-linux.gschema.xml'
)

$formatCheckFiles = New-Object System.Collections.Generic.List[string]
foreach ($item in $payloadFiles) {
    $formatCheckFiles.Add($item)
}
foreach ($shFile in @('scripts/install.sh', 'scripts/uninstall.sh')) {
    if (Test-Path -LiteralPath (Join-Path $projectRoot $shFile) -PathType Leaf) {
        $formatCheckFiles.Add($shFile)
    }
}

$srcDir = Join-Path $projectRoot 'src'
if (Test-Path -LiteralPath $srcDir -PathType Container) {
    $srcItems = Get-ChildItem -LiteralPath $srcDir -Recurse -File
    foreach ($srcFile in $srcItems) {
        $rel = $srcFile.FullName.Substring($projectRoot.Length + 1).Replace('\', '/')
        $formatCheckFiles.Add($rel)
    }
}

Write-Host '[1/5] Verificando formato UTF-8 sin BOM y LF de los archivos para Linux (incluido src/)...' -ForegroundColor Cyan
Test-LinuxFileFormatting -ProjectRoot $projectRoot -RelativePaths $formatCheckFiles.ToArray()

# Incluir directorios opcionales si existen en fases futuras
$optionalDirs = @('src', 'locale', 'icons', 'assets')
$tarEntries = New-Object System.Collections.Generic.List[string]
foreach ($item in $payloadFiles) {
    $tarEntries.Add($item)
}
foreach ($optDir in $optionalDirs) {
    $fullOptDir = Join-Path $projectRoot $optDir
    if (Test-Path -LiteralPath $fullOptDir -PathType Container) {
        $tarEntries.Add($optDir)
    }
}

$tempTarName = "winos-sync-$([System.Guid]::NewGuid().ToString('N')).tar.gz"
$localTarPath = Join-Path ([System.IO.Path]::GetTempPath()) $tempTarName
$remoteTarPath = "/tmp/$tempTarName"

try {
    Write-Host '[2/5] Empaquetando extension con tar...' -ForegroundColor Cyan
    Push-Location -LiteralPath $projectRoot
    try {
        $tarArgs = @('-czf', $localTarPath) + $tarEntries.ToArray()
        & tar.exe @tarArgs
        if ($LASTEXITCODE -ne 0) {
            throw "tar.exe fallo con codigo de salida $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }

    Write-Host "[3/5] Transfiriendo paquete a $SshHost por scp..." -ForegroundColor Cyan
    & scp.exe -q $localTarPath "${SshHost}:${remoteTarPath}"
    if ($LASTEXITCODE -ne 0) {
        throw "scp.exe fallo con codigo de salida $LASTEXITCODE."
    }

    Write-Host '[4/5] Instalando en ~/.local y compilando esquema con glib-compile-schemas --strict...' -ForegroundColor Cyan
    $enableFlag = '0'
    if ($Enable.IsPresent) { $enableFlag = '1' }

    $openPrefsFlag = '0'
    if ($OpenPrefs.IsPresent) { $openPrefsFlag = '1' }

    $skipJournalFlag = '0'
    if ($SkipJournal.IsPresent) { $skipJournalFlag = '1' }

    $remoteScript = @"
set -euo pipefail
UUID='$Uuid'
REMOTE_TAR='$remoteTarPath'
EXT_DIR="`${HOME}/.local/share/gnome-shell/extensions/`${UUID}"

cleanup() {
    rm -f "`${REMOTE_TAR}"
}
trap cleanup EXIT

mkdir -p "`${HOME}/.local/share/gnome-shell/extensions"
rm -rf "`${EXT_DIR}"
mkdir -p "`${EXT_DIR}"
tar -xzf "`${REMOTE_TAR}" -C "`${EXT_DIR}"
chmod -R u+rwX,go+rX,go-w "`${EXT_DIR}"

/usr/bin/glib-compile-schemas --strict "`${EXT_DIR}/schemas"

echo "Instalado en: `${EXT_DIR}"
echo "Esquema compilado: `${EXT_DIR}/schemas/gschemas.compiled"
ls -la "`${EXT_DIR}" "`${EXT_DIR}/schemas"

export XDG_RUNTIME_DIR=/run/user/1000
export WAYLAND_DISPLAY=wayland-0
export DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
export GSK_RENDERER=cairo

if [ '$enableFlag' = '1' ]; then
    echo "--- Habilitando extension ---"
    gnome-extensions enable "`${UUID}" || echo "Aviso: GNOME Shell puede requerir recargar sesion para detectar una extension recien instalada por primera vez."
fi

if [ '$openPrefsFlag' = '1' ]; then
    echo "--- Abriendo ventana de preferencias ---"
    nohup gnome-extensions prefs "`${UUID}" >/tmp/winos-prefs.log 2>&1 </dev/null &
    sleep 1
    if [ -s /tmp/winos-prefs.log ]; then
        cat /tmp/winos-prefs.log
    fi
    rm -f /tmp/winos-prefs.log
fi

if [ '$skipJournalFlag' = '0' ]; then
    echo "--- Registros recientes en journalctl --user (ultimas $JournalLines lineas relevantes) ---"
    JOURNAL_OUT="`$(journalctl --user -n 200 --no-pager -p warning..emerg 2>&1 | grep -iE 'gnome-shell|gjs|winos-linux|org\.gnome\.Shell\.Extensions|gschema|adwaita|gtk' || true)"
    if [ -n "`${JOURNAL_OUT}" ]; then
        printf '%s\n' "`${JOURNAL_OUT}" | tail -n $JournalLines
    else
        echo "Sin errores ni advertencias recientes relacionados con GNOME Shell/GJS/WinOs-linux."
    fi
fi
"@

    Invoke-RemoteBash -TargetHost $SshHost -ScriptContent $remoteScript
} finally {
    if (Test-Path -LiteralPath $localTarPath -PathType Leaf) {
        Remove-Item -LiteralPath $localTarPath -Force -ErrorAction SilentlyContinue
    }
}

if ($Screenshot.IsPresent) {
    Write-Host '[5/5] Tomando captura real de la VM con VBoxManage...' -ForegroundColor Cyan
    if ($ScreenshotDelaySeconds -gt 0) {
        Start-Sleep -Seconds $ScreenshotDelaySeconds
    }

    if (-not (Test-Path -LiteralPath $scratchDir -PathType Container)) {
        [void](New-Item -ItemType Directory -Path $scratchDir -Force)
    }

    $safeName = $ScreenshotName
    if (-not $safeName.EndsWith('.png', [System.StringComparison]::OrdinalIgnoreCase)) {
        $safeName = "$safeName.png"
    }
    $screenshotPath = Join-Path $scratchDir $safeName

    $vboxManage = Resolve-VBoxManagePath
    Write-Host "VBoxManage detectado: $vboxManage"
    & $vboxManage controlvm $VmName screenshotpng $screenshotPath
    if ($LASTEXITCODE -ne 0) {
        throw "VBoxManage screenshotpng fallo con codigo de salida $LASTEXITCODE."
    }
    Write-Host "Captura guardada en: $screenshotPath" -ForegroundColor Green
} else {
    Write-Host '[5/5] Sincronizacion completada (sin captura solicitada).' -ForegroundColor Green
}
