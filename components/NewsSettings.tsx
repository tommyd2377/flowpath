'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { BriefingProfileSchema, type BriefingProfile } from '@/lib/briefing-profile';
import { NewsIssueLog, issueReport } from '@/lib/news-issues';

export function NewsDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="news-dialog" ref={dialog} aria-label={title} onClose={onClose}
    onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
    <header><h2>{title}</h2><button type="button" aria-label={'Close ' + title} onClick={() => dialog.current?.close()}><X size={20} /></button></header>
    <div className="news-dialog-body">{children}</div>
  </dialog>;
}

export function BriefingSettings({ profile, onSave, onDelete, onInterview, onClose, error }: {
  profile: BriefingProfile | null; onSave: (profile: BriefingProfile) => boolean; onDelete: () => boolean;
  onInterview: () => void; onClose: () => void; error: string;
}) {
  const value = profile ?? BriefingProfileSchema.parse({});
  const [invalid, setInvalid] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  return <NewsDialog title="Your Briefing" onClose={onClose}>
    <p>Shape a briefing around your interests and the time you have.</p>
    <button type="button" className="news-primary" onClick={onInterview}>{profile ? 'Retake voice interview' : 'Start voice interview'}</button>
    <form onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      const parsed = BriefingProfileSchema.safeParse({ name: String(data.get('name')).trim(), background: String(data.get('background')).trim(),
        region: String(data.get('region')).trim(), interests: String(data.get('interests')).split(',').map(item => item.trim()).filter(Boolean),
        perspective: String(data.get('perspective')).trim(), depth: data.get('depth'), minutes: Number(data.get('minutes')) });
      if (!parsed.success) { setInvalid('Check your answers. Use up to 12 interests and a briefing length between 1 and 30 minutes.'); return; }
      setInvalid(''); if (onSave(parsed.data)) onClose();
    }}>
      <label>Name <input name="name" autoComplete="off" maxLength={80} defaultValue={value.name} /></label>
      <label>What you do <input name="background" autoComplete="off" maxLength={240} defaultValue={value.background} /></label>
      <label>City or region <input name="region" autoComplete="off" maxLength={120} defaultValue={value.region} /></label>
      <label>Interests, separated by commas <textarea name="interests" maxLength={971} defaultValue={value.interests.join(', ')} /></label>
      <label>What would you like to understand better? <textarea name="perspective" maxLength={240} defaultValue={value.perspective} /></label>
      <label>Depth <select name="depth" defaultValue={value.depth}><option value="quick">Quick overview</option><option value="balanced">A bit of both</option><option value="deep">In depth</option></select></label>
      <label>Available minutes <input name="minutes" type="number" min={1} max={30} required defaultValue={value.minutes} /></label>
      <p className="news-help">The first three headlines stay in place. Your city or region gets extra priority, followed by your profession, interests and goals. Local coverage depends on stories available in the shared briefing. Time and depth guide the voice. Calls last up to five minutes; when available, Add 5 minutes keeps the same call going.</p>
      <p className="news-help">Preferences stay in this browser. Only headline order, time and depth guide personalized news sessions. OpenAI processes interview audio and answers. Avoid sharing sensitive information.</p>
      {(invalid || error) && <p role="alert">{invalid || error}</p>}
      <div className="news-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="news-primary">Save briefing</button></div>
    </form>
    {profile && (confirmDelete ? <div className="news-actions"><span>Delete saved preferences?</span><button type="button" onClick={() => { if (onDelete()) onClose(); }}>Delete preferences</button><button type="button" onClick={() => setConfirmDelete(false)}>Keep preferences</button></div>
      : <button type="button" onClick={() => setConfirmDelete(true)}>Delete saved preferences</button>)}
  </NewsDialog>;
}

export function IssueReports({ log, onClose }: { log: NewsIssueLog; onClose: () => void }) {
  useSyncExternalStore(log.subscribe, log.snapshot, () => 0);
  const [selected, setSelected] = useState(log.marks.map(mark => mark.id));
  const [recent, setRecent] = useState(false);
  const [details, setDetails] = useState(true);
  const [category, setCategory] = useState('Voice');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState('');
  const last = log.recentReport();
  const marks = [...log.marks.filter(mark => selected.includes(mark.id)), ...(recent && last ? [last] : [])];
  const preview = issueReport(category, note, marks, details);
  const canShare = Boolean(note.trim() || details && marks.length);
  return <NewsDialog title="Report an issue" onClose={onClose}>
    <p>Mark a moment during a conversation, then review it here. Nothing is sent automatically.</p>
    {log.marks.length > 0 && <fieldset><legend>Marked moments</legend>
      <button type="button" onClick={() => setSelected(log.marks.map(mark => mark.id))}>Select All</button>
      {log.marks.map((mark, index) => <label className="news-check" key={mark.id}><input type="checkbox" checked={selected.includes(mark.id)} onChange={event => setSelected(event.target.checked ? [...selected, mark.id] : selected.filter(id => id !== mark.id))} />Issue {index + 1} · {new Date(mark.at).toLocaleTimeString()}</label>)}
      <button type="button" disabled={!selected.length} onClick={() => { log.discard(selected); setSelected([]); }}>Discard selected marks</button>
    </fieldset>}
    {last && <label className="news-check"><input type="checkbox" checked={recent} onChange={event => setRecent(event.target.checked)} />Include recent conversation details</label>}
    <label>Category <select value={category} onChange={event => setCategory(event.target.value)}>{['Voice', 'Navigation', 'Answer', 'Display', 'Other'].map(item => <option key={item}>{item}</option>)}</select></label>
    <label>What happened? <textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)} /></label>
    <label className="news-check"><input type="checkbox" checked={details} onChange={event => setDetails(event.target.checked)} />Include technical details</label>
    <p className="news-help">Details contain event times and actions around each mark: up to 90 seconds before and 10 seconds after. Reports omit audio, transcripts, article titles and device IDs. Marks stay in memory until discarded or this page closes.</p>
    <pre className="news-report-preview" tabIndex={0}>{preview}</pre>
    <div className="news-actions"><button type="button" disabled={!canShare} onClick={async () => {
      try { await navigator.clipboard.writeText(preview); setStatus('Report copied.'); } catch { setStatus('Copy unavailable. Select the report text to copy it.'); }
    }}>Copy all reports</button>
    {canShare && <a className="news-button" href={'mailto:flowpathsupport@icloud.com?subject=' + encodeURIComponent('FlowPath News web issue') + '&body=' + encodeURIComponent(preview)}>Review in Mail</a>}</div>
    {status && <p role="status">{status}</p>}
  </NewsDialog>;
}
