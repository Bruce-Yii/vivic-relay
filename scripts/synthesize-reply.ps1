# An intentionally long reply. Synthesize to a file only, never to a speaker.
Add-Type -AssemblyName System.Speech
$s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $s.SelectVoice('Microsoft Zira Desktop')
  $format=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(48000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
  $s.SetOutputToWaveFile((Join-Path $PSScriptRoot '../work/relay-reply.wav'),$format)
  $s.Speak('The dependency is still open and we need a teammate to verify the release conditions before we can begin the next phase of testing on either platform.')
}finally{$s.Dispose()}
