'use client';

import { useState } from 'react';
import { Download, StickyNote, Trash2 } from 'lucide-react';
import { Button, Textarea } from '@/components/ui/primitives';
import { repos } from '@/lib/db';
import { renderLessonCardSvg } from '@/lib/learning/lessonCard';
import type { Analysis, LessonNote, StoredGame } from '@/lib/types';
import { pushToast } from '@/store/toast';

/**
 * Private lesson note + lesson-card export for the currently viewed moment.
 * Notes stay in local IndexedDB and export with the rest of the user's data.
 */
export function LessonNoteEditor({
  game,
  analysis,
  ply,
  orientation,
  theme,
  note,
  onChanged,
}: {
  game: StoredGame;
  analysis: Analysis;
  ply: number;
  orientation: 'white' | 'black';
  theme: 'dark' | 'light';
  note: LessonNote | undefined;
  onChanged: (note: LessonNote | undefined) => void;
}) {
  const [draft, setDraft] = useState(note?.text ?? '');
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    const text = draft.trim();
    setBusy(true);
    try {
      if (!text) {
        if (note) {
          await repos.deleteNote(note.id);
          onChanged(undefined);
        }
        return;
      }
      const now = Date.now();
      const next: LessonNote = {
        id: note?.id ?? `${game.userKey}:${game.id}:${ply}:${now}`,
        userKey: game.userKey,
        gameId: game.id,
        ply,
        fen: analysis.positions[Math.max(0, ply - 1)]?.fen ?? '',
        text: text.slice(0, 2000),
        createdAt: note?.createdAt ?? now,
        updatedAt: now,
      };
      await repos.saveNote(next);
      onChanged(next);
      pushToast('Note saved locally.', 'success');
    } catch {
      pushToast('Couldn’t save this note in this browser.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!note || busy) return;
    setBusy(true);
    try {
      await repos.deleteNote(note.id);
      setDraft('');
      onChanged(undefined);
      pushToast('Note deleted.', 'success');
    } catch {
      pushToast('Couldn’t delete this note.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function exportCard() {
    try {
      const svg = renderLessonCardSvg({
        game,
        analysis,
        ply,
        note: draft,
        orientation,
        theme,
      });
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `en-passant-lesson-${ply}.svg`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      pushToast('Lesson card exported. No usernames or game links are included.', 'success');
    } catch {
      pushToast('Couldn’t export a lesson card for this position.', 'error');
    }
  }

  return (
    <div className="rounded-xl border border-border bg-surface-2/60 p-3" data-testid="lesson-note">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted uppercase">
          <StickyNote className="size-3.5" aria-hidden />
          Private note · move {Math.ceil(ply / 2)}
        </p>
        <Button variant="ghost" size="sm" onClick={exportCard}>
          <Download className="size-3.5" aria-hidden />
          Export card
        </Button>
      </div>
      <label htmlFor="lesson-note-input" className="visually-hidden">
        Private note for this position
      </label>
      <Textarea
        id="lesson-note-input"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="What do you want to remember about this position?"
        className="mt-2 min-h-16 font-sans text-[13px]"
      />
      <div className="mt-2 flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => void save()} loading={busy} disabled={draft.trim() === (note?.text ?? '')}>
          Save note
        </Button>
        {note ? (
          <Button variant="ghost" size="sm" onClick={() => void remove()} disabled={busy}>
            <Trash2 className="size-3.5" aria-hidden />
            Delete
          </Button>
        ) : null}
        <span className="ml-auto text-[10px] text-muted">Stored on this device only</span>
      </div>
      <p className="mt-1.5 text-[10px] text-muted">Exports include this position, the played move and your note — never player names.</p>
    </div>
  );
}
