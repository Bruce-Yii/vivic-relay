# Generates only synthetic speech. No microphone or speaker output.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$dir=[IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot '../work/relay-speech'))
$lines=@('Release both platforms at twenty five percent.', 'Wait, Android only at five percent.', 'Okay.', 'What is blocking us?', 'Who owns it?', 'Relay, what is blocking us?', 'Sounds good.', 'Stop.')
$s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  foreach($voice in @('David','Zira')){
    $s.SelectVoice("Microsoft $voice Desktop")
    for($i=0;$i -lt $lines.Count;$i++){
      $s.SetOutputToWaveFile((Join-Path $dir.FullName "$voice-$i.wav"))
      $s.Speak($lines[$i])
      $s.SetOutputToNull()
    }
    $s.SetOutputToWaveFile((Join-Path $dir.Parent.FullName "relay-hey-$voice.wav"))
    $s.Speak("Hey Relay, what is blocking us?")
    $s.SetOutputToNull()
  }
}finally{$s.Dispose()}
