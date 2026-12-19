import React, { useState } from 'react';
import { Button, Label, Stack, Text, TextArea, SectionMessage } from '@forge/react';
import { readMeeting, reviewChoices } from '../core/meeting.js';

export function MeetingNotes({ onSelect, onInvalidate, disabled }) {
  const [source, setSource] = useState('');
  const [result, setResult] = useState(null);
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(4);
  function extract() {
    try {
      const turns = readMeeting(source);
      const choices = reviewChoices(turns);
      const active = turns.filter(t=>!t.replacedBy && !choices.get(t.index)?.superseded);
      const candidates = active.map(t=>choices.get(t.index)).filter(t=>t?.invalidates);
      const conflict = active.some(t=>choices.get(t.index)?.conflict);
      setResult({candidates, conflict, skipped:active.filter(t=>!t.invalidates).length, superseded:turns.length-active.length});
      setLimit(4);
    } catch (error) {
      setResult({error:error.message});
    }
  }
  if (!open) return <Button isDisabled={disabled} onClick={()=>setOpen(true)}>Use meeting notes</Button>;
  return <Stack space="space.100">
    <Label labelFor="relay-notes">Meeting excerpt · one speaker turn per line</Label>
    <TextArea id="relay-notes" name="relay-notes" minimumRows={4} maxLength={12001}
      isDisabled={disabled} value={source} placeholder={'Roll out to both platforms.\nWait, only Android at 5%.\nOkay.'}
      onChange={e=>{onInvalidate(); setSource(e.target.value); setResult(null);}} />
    <Text size="small">Paste text or VIVIC JSON lines from one meeting. Only the proposal you choose goes to the Jira check.</Text>
    <Button isDisabled={disabled || !source.trim()} onClick={extract}>Find possible decisions</Button>
    {result?.error && <SectionMessage appearance="error"><Text>{result.error}</Text></SectionMessage>}
    {result?.candidates && <Stack space="space.100">
      <Text weight="semibold">{result.candidates.length ? 'Newest first · choose the version to review' : 'No proposal found. Add a statement or enter a plan manually.'}</Text>
      <Text size="small">{result.skipped} possible questions, controls or acknowledgments left out. {result.superseded} superseded proposals hidden.</Text>
      {result.conflict && <Text>Restate the release scope and final stop condition together.</Text>}
      {result.candidates.slice(0,limit).map(t=><Stack key={t.index} space="space.050">
        {t.scopeIndex && <Text>Review turns {t.scopeIndex} + {t.index} together</Text>}
        <Text>{t.text}</Text>
        {t.text.length > 400 ? <Text size="small">Over 400 characters. Shorten this turn before reviewing.</Text> :
          <Button isDisabled={disabled} onClick={()=>{onSelect(t.text);setOpen(false);}}>
            {t.kind === 'correction' ? 'Use correction' : 'Use statement'} · {t.index}
          </Button>}
      </Stack>)}
      {result.candidates.length > limit && <Button onClick={()=>setLimit(limit+4)}>Show earlier turns</Button>}
    </Stack>}
    <Button isDisabled={disabled} onClick={()=>{setOpen(false);setResult(null);setSource('');}}>Clear notes</Button>
  </Stack>;
}
