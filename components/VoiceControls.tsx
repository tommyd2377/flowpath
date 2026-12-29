'use client';

import { Captions, Check, ChevronDown, Mic, Play, Square, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NEWS_VOICES, type NewsVoice } from '@/lib/gpt-live/voices';

type Props = {
  voice: NewsVoice;
  onVoice: (voice: NewsVoice) => void;
  captions: boolean;
  onCaptions: (enabled: boolean) => void;
  active: boolean;
  micOn: boolean;
  children?: ReactNode;
};

export default function VoiceControls({ voice, onVoice, captions, onCaptions, active, micOn, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<NewsVoice | null>(null);
  const [failed, setFailed] = useState(false);
  const selected = NEWS_VOICES.find(item => item.id === voice)!;

  function stopSample() {
    audio.current?.pause();
    audio.current = null;
    setPlaying(null);
  }

  useEffect(() => () => { audio.current?.pause(); }, []);

  function preview(id: NewsVoice) {
    stopSample();
    setFailed(false);
    if (id === playing || active) return;
    const sample = new Audio(`/voices/${id}.wav`);
    audio.current = sample;
    setPlaying(id);
    sample.onended = () => { if (audio.current === sample) stopSample(); };
    const fail = () => {
      if (audio.current !== sample) return;
      stopSample();
      setFailed(true);
    };
    sample.onerror = fail;
    void sample.play().catch(fail);
  }

  return (
    <div className="voice-controls">
      {micOn && <Mic size={16} color="#79d9bf" role="img" aria-label="Microphone on" />}
      <button type="button" aria-haspopup="dialog" onClick={() => { setFailed(false); dialog.current?.showModal(); }}>
        Voice <span aria-hidden="true">·</span> <strong>{selected.name}</strong><ChevronDown size={14} aria-hidden="true" />
      </button>
      <button type="button" aria-pressed={captions} onClick={() => onCaptions(!captions)}>
        <Captions size={17} aria-hidden="true" /> Captions
      </button>
      <dialog className="voice-picker" aria-labelledby="choose-voice" aria-describedby="voice-samples" ref={dialog}
        onClose={stopSample} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div className="voice-picker-body">
          <header>
            <h2 id="choose-voice">Choose a voice</h2>
            <button type="button" aria-label="Close voice picker" onClick={() => dialog.current?.close()}><X size={18} /></button>
          </header>
          <p id="voice-samples">{active ? 'Your choice applies to your next conversation. End this one to preview voices.' : 'Listen to a sample, then select your AI news analyst.'}</p>
          {NEWS_VOICES.map(item => (
            <div key={item.id} className="voice-option" data-selected={item.id === voice}>
              {!active && <button type="button" className="voice-play"
                aria-label={playing === item.id ? `Stop ${item.name} preview` : `Preview ${item.name}`}
                onClick={() => preview(item.id)}>
                {playing === item.id ? <Square size={13} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
              </button>}
              <button type="button" className="voice-choice" aria-pressed={item.id === voice}
                onClick={() => { onVoice(item.id); dialog.current?.close(); }}>
                <strong>{item.name}</strong><span>{item.label}</span>
                {item.id === voice && <Check size={17} aria-hidden="true" />}
              </button>
            </div>
          ))}
          {failed && <p role="status">Couldn’t play that sample. You can still select a voice.</p>}
          {children}
        </div>
      </dialog>
    </div>
  );
}
