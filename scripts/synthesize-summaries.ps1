# Generic summaries only. Do not put issue keys, names or test data into the audio.
Add-Type -AssemblyName System.Speech
$phrases = @{
  app='This issue is assigned to an application account. Assign a person and review the new version before handing off.'
  person='There is an assignee. Check the name on screen. Acceptance is still unconfirmed.'
  vacant='This issue is unassigned. Choose a person to take ownership.'
  clear='No open blocking links visible. Release approval is still unconfirmed.'
  blocked='There are open blocking links. Check the issue and its status on screen.'
  status='The latest issue status is on screen.'
}
$dir=Join-Path $PSScriptRoot '../src/forge-app/resources/relay/audio'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
foreach ($key in $phrases.Keys) {
  $s = [System.Speech.Synthesis.SpeechSynthesizer]::new()
  $wav=Join-Path $PSScriptRoot "../work/summary-$key.wav"
  try {
    $s.SelectVoice('Microsoft Zira Desktop')
    $s.SetOutputToWaveFile($wav)
    $s.Speak($phrases[$key])
  } finally { $s.Dispose() }
  ffmpeg -loglevel error -y -i $wav -b:a 48k (Join-Path $dir "$key.mp3")
  if($LASTEXITCODE){throw "Cannot encode $key"}
}
