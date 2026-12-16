$ErrorActionPreference = 'Stop'

$Root = $PSScriptRoot
$BinDir = Join-Path $Root 'bin'
$ModelsDir = Join-Path $Root 'models'

New-Item -ItemType Directory -Force -Path $BinDir, $ModelsDir | Out-Null

$ExePath = Join-Path $BinDir 'upscayl-bin.exe'
if (-not (Test-Path $ExePath)) {
    $ZipUrl = 'https://github.com/upscayl/upscayl-ncnn/releases/download/20251207-174704/upscayl-bin-20251207-174704-windows.zip'
    $TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("upscayl-" + [System.Guid]::NewGuid().ToString('N'))
    $ZipPath = Join-Path $TempDir 'upscayl-bin.zip'
    $ExtractDir = Join-Path $TempDir 'extracted'
    New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
    try {
        Invoke-WebRequest -Uri $ZipUrl -OutFile $ZipPath
        Expand-Archive -Path $ZipPath -DestinationPath $ExtractDir -Force
        $FoundExe = Get-ChildItem -Path $ExtractDir -Filter 'upscayl-bin.exe' -Recurse -File | Select-Object -First 1
        if (-not $FoundExe) {
            throw 'upscayl-bin.exe not found in archive'
        }
        Move-Item -Path $FoundExe.FullName -Destination $ExePath -Force
        Get-ChildItem -Path $FoundExe.DirectoryName -Filter '*.dll' -File | ForEach-Object {
            $DestDll = Join-Path $BinDir $_.Name
            if (-not (Test-Path $DestDll)) {
                Move-Item -Path $_.FullName -Destination $DestDll
            }
        }
    } finally {
        Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

$ModelsApi = 'https://api.github.com/repos/upscayl/upscayl/contents/resources/models'
$Headers = @{ 'User-Agent' = 'orvyn-upscayl-installer' }
$ModelEntries = Invoke-RestMethod -Uri $ModelsApi -Headers $Headers
foreach ($Entry in $ModelEntries) {
    if ($Entry.type -eq 'file' -and ($Entry.name -like '*.param' -or $Entry.name -like '*.bin')) {
        $DestFile = Join-Path $ModelsDir $Entry.name
        if (-not (Test-Path $DestFile)) {
            Invoke-WebRequest -Uri $Entry.download_url -OutFile $DestFile -Headers $Headers
        }
    }
}

$VenvDir = Join-Path $Root '.venv'
$VenvPython = Join-Path $VenvDir 'Scripts\python.exe'
if (-not (Test-Path $VenvPython)) {
    python -m venv $VenvDir
    if ($LASTEXITCODE -ne 0) {
        throw "python -m venv failed with exit code $LASTEXITCODE"
    }
}

& $VenvPython -m pip install -r (Join-Path $Root 'requirements.txt')
if ($LASTEXITCODE -ne 0) {
    throw "pip install failed with exit code $LASTEXITCODE"
}
