param(
  [ValidateSet('Demo','Desk','Mic','Check','CheckDesk','InstallBase')][string]$Mode='Demo',
  [switch]$Consent
)
$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
  if ($Mode -eq 'InstallBase') {
    $commit='ae2f295f2839de48c97b878e172ff9683eecc11a'
    $base='work/vivic-live/ae2f295f2'
    if (!(Test-Path -LiteralPath $base)) {
      git clone --filter=blob:none --no-checkout https://github.com/ECdison6227/vivic-live.git $base
      if ($LASTEXITCODE) {throw 'Vivic clone failed'}
      git -C $base sparse-checkout set src local test scripts web docs deploy probes
      if ($LASTEXITCODE) {throw 'Sparse checkout failed'}
      git -C $base checkout --detach $commit
      if ($LASTEXITCODE) {throw 'Vivic checkout failed'}
    }
    if (!(Test-Path -LiteralPath "$base/.git") -or (git -C $base rev-parse HEAD) -ne $commit) {
      throw "Unexpected checkout in $base. Existing files left in place."
    }
    git -C $base diff --quiet HEAD --
    if ($LASTEXITCODE) {throw 'Local Vivic changes detected. Review before installing.'}
    npm ci --prefix $base --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE) {throw 'Vivic dependency installation failed'}
    Write-Host "Vivic Live $commit ready. Speech models are installed separately."
    return
  }
  if ($Mode -eq 'Mic' -and !$Consent) {throw 'Obtain consent from everyone and use -Mode Mic -Consent.'}
  $files=@('work/vivic-live/ae2f295f2/src/session.ts','work/vivic-live/ae2f295f2/node_modules/ws/package.json',
           'work/relay-hf/models--Systran--faster-whisper-base.en','work/vivic-live/ae2f295f2/local/asr_server.py')
  if ($Mode -ne 'CheckDesk') {$files+='work/vivic-url.txt'}
  if ($Mode -in @('CheckDesk','Desk','Check')) {
    $files+=@('scripts/desk/index.html','scripts/desk/desk.js','scripts/desk/mic.js','scripts/desk/desk.css')
    foreach($clip in 'app','person','vacant','blocked','clear','status'){
      $files+="src/forge-app/resources/relay/audio/$clip.mp3"
    }
  }
  if ($Mode -in @('Demo','Check')) {$files+='work/relay-continuous/David-hey.wav'}
  foreach($file in $files){if(!(Test-Path -LiteralPath $file)){throw "Missing $file. See docs/RELAY-SPEECH-TEST.md."}}
  $asr='work/sherpa-onnx-streaming-paraformer-bilingual-zh-en'
  foreach($part in 'encoder','decoder'){
    if (!(Test-Path -LiteralPath "$asr/$part.int8.onnx") -and !(Test-Path -LiteralPath "$asr/$part.onnx")){
      throw "Missing $part model in $asr. See docs/RELAY-SPEECH-TEST.md."
    }
  }
  if (!(Test-Path -LiteralPath "$asr/tokens.txt")) {throw "Missing $asr/tokens.txt"}
  node -e "if(Number(process.versions.node.split('.')[0])<24) process.exit(1)"
  if($LASTEXITCODE){throw 'Node.js 24 or newer required.'}
  python -c "import sys;sys.path.insert(0,'scripts');import websockets, numpy, sherpa_onnx, faster_whisper, stop_score, overlap_stop"
  if($LASTEXITCODE){throw 'Check the speech dependencies and local ONNX files before pairing.'}
  if($Mode -in @('Mic','Check')){
    python -c "import sys;sys.path.insert(0,'work/relay-mic');import sounddevice"
    if($LASTEXITCODE){throw 'Install sounddevice in work/relay-mic first.'}
  }
  if ($Mode -in @('CheckDesk','Check')) {
    node --input-type=module -e "import './scripts/vivic-desk.mjs'; import './work/vivic-live/ae2f295f2/src/session.ts'; import './work/vivic-live/ae2f295f2/src/providers/localSpeech.ts';"
    if ($LASTEXITCODE) {throw 'Vivic Live modules could not load. Run InstallBase first.'}
    python -c "import sys,runpy;sys.path.insert(0,'scripts');m=runpy.run_path('scripts/vivic-asr.py');print('English models: base.en' + (' and tiny.en' if m['short_model'] is not None else ''))"
    if ($LASTEXITCODE) {throw 'Could not load the local speech models. Check the local model cache.'}
    Write-Host 'Desk dependencies loaded. No pairing, recording, speaker playback or Jira request.'
    return
  }
  node scripts/vivic-link.mjs
  if($LASTEXITCODE){throw 'Could not prepare the sender.'}
  $code=Get-Content -LiteralPath work/vivic-code.txt -Raw
  Write-Host "Select a Jira issue, open Connect Vivic Live, enter $code and click Connect live."
  $go=Read-Host 'When Jira says Listening for Vivic commands, press Enter to start. Type Q to cancel'
  if($go -ne ''){return}
  if($Mode -eq 'Mic'){node scripts/vivic-stream.mjs --jira --mic --consent}
  elseif($Mode -eq 'Desk'){node scripts/vivic-stream.mjs --jira --desk}
  else{node scripts/vivic-stream.mjs --jira}
  if($LASTEXITCODE){throw 'The sender stopped before verification. Disconnect and generate a new code.'}
  Write-Host 'Click Disconnect in Jira when done.'
} finally {Pop-Location}
