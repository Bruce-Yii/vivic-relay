# Synthetic speaker reference for the local echo regression. No audio output.
Add-Type -AssemblyName System.Speech
$s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $s.SelectVoice('Microsoft David Desktop')
  $s.SetOutputToWaveFile((Join-Path $PSScriptRoot '../work/relay-echo.wav'))
  $s.Speak('No open blocking links visible. Release approval is still unconfirmed.')
}finally{$s.Dispose()}
