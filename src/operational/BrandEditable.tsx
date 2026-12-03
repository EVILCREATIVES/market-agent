import { useState, type FormEvent, type ReactNode } from "react";
import { Pencil } from "lucide-react";

/** Saves one written entry of the brand. `path` names it, for example "design.photography.subject". */
export type SaveEntry = (path: string, value: string, reason: string) => Promise<unknown>;

/**
 * A written entry of the Brand Bible or the visual guidelines that can be corrected in place.
 * Without `onSave` it only shows the entry. Saved corrections are remembered for the brand.
 */
export function Editable({ path, value, label, onSave, busy, children, hideValue }: {
  path: string; value: string; label: string; onSave?: SaveEntry; busy?: boolean; children?: ReactNode; hideValue?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [reason, setReason] = useState("");
  const shown = hideValue ? null : children ?? <p>{value}</p>;
  if (!onSave) return <>{shown}</>;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    if (text.trim() === value.trim() || await onSave(path, text.trim(), reason.trim())) { setEditing(false); setReason(""); }
  };
  return editing ? <form className="byb-entry-edit" onSubmit={(event) => void save(event)}>
    <label className="byb-field"><span>{label}</span>
      <textarea autoFocus rows={Math.min(10, Math.max(2, Math.ceil(value.length / 90)))} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} required /></label>
    <label className="byb-field"><span>Why · optional, remembered for this brand</span>
      <input value={reason} maxLength={800} onChange={(event) => setReason(event.target.value)} /></label>
    <div className="byb-actions"><button className="byb-primary" disabled={busy}>Save</button>
      <button className="byb-outline" type="button" onClick={() => setEditing(false)}>Cancel</button></div>
  </form> : <>{shown}
    <button type="button" className="byb-textlink byb-entry-edit-button" disabled={busy} aria-label={`Edit ${label}`} onClick={() => { setText(value); setEditing(true); }}>
      <Pencil size={12} /> {hideValue ? `Edit ${label.toLowerCase()}` : "Edit"}</button></>;
}
