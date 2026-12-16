$ErrorActionPreference = 'Stop'

$python = '.\.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    throw "Virtual environment not found at $python. Run the host setup first."
}

& $python -m pip install torch --index-url https://download.pytorch.org/whl/cu128
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $python -m pip install -r requirements-kandinsky.txt
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $python -c "import torch; print('torch.cuda.is_available():', torch.cuda.is_available())"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
