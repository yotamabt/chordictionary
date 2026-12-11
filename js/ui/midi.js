// Web MIDI input: reports the set of held notes.
export async function connectMidi({ onChange, onStatus }) {
  if (!navigator.requestMIDIAccess) {
    onStatus('Web MIDI is not supported in this browser (try Chrome or Edge).');
    return false;
  }
  let access;
  try {
    access = await navigator.requestMIDIAccess();
  } catch {
    onStatus('MIDI access was denied.');
    return false;
  }
  const held = new Set();
  const attach = () => {
    let count = 0;
    for (const input of access.inputs.values()) {
      count++;
      input.onmidimessage = (e) => {
        const [status, note, vel] = e.data;
        const cmd = status & 0xf0;
        if (cmd === 0x90 && vel > 0) held.add(note);
        else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) held.delete(note);
        else return;
        onChange(new Set(held), cmd === 0x90 && vel > 0 ? note : null);
      };
    }
    onStatus(count ? `MIDI: ${[...access.inputs.values()].map((i) => i.name).join(', ')}` : 'MIDI ready — no device connected');
  };
  access.onstatechange = attach;
  attach();
  return true;
}
