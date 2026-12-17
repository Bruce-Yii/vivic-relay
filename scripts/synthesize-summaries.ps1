# Generic summaries only. Do not put issue keys, names or test data into the audio.
Add-Type -AssemblyName System.Speech
$phrases = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../src/forge-app/src/live/summaries.json') | ConvertFrom-Json
$dir=Join-Path $PSScriptRoot '../src/forge-app/resources/relay/audio'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
foreach ($key in $phrases.PSObject.Properties.Name) {
  $s = [System.Speech.Synthesis.SpeechSynthesizer]::new()
  $wav=Join-Path $PSScriptRoot "../work/summary-$key.wav"
  try {
    $s.SelectVoice('Microsoft Zira Desktop')
    $s.SetOutputToWaveFile($wav)
    $s.Speak($phrases.$key)
  } finally { $s.Dispose() }
  ffmpeg -loglevel error -y -i $wav -b:a 48k (Join-Path $dir "$key.mp3")
  if($LASTEXITCODE){throw "Cannot encode $key"}
}
