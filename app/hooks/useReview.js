import { useState, useEffect, useRef } from "react";
import { reportClientError } from "../lib/report.js";

export function useReview({ dbWords, applySchedule, stage, onGradeError, onGradeStale }) {
  const [queue, setQueue] = useState([]);
  const [revIdx, setRevIdx] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);
  const [grading, setGrading] = useState(false);
  const [mode, setMode] = useState("due");
  const isRepeat = mode === "repeat";
  const isNewReview = mode === "new";
  // Reverse practice (app/lib/reverse.js): English → Finnish. "reverse" is
  // graded on the word's reverse card rather than its forward schedule;
  // "reverse-practice" is the ungraded pass offered once nothing is left to
  // grade, and writes nothing. isReverse covers both: they show the same card.
  const isReversePractice = mode === "reverse-practice";
  const isReverse = mode === "reverse" || isReversePractice;
  const isGradedReverse = mode === "reverse";
  const scheduleOf = (w) => scheduleIn(w, isGradedReverse);
  // Each card's next_review_at as this pass first saw it, moved on only by
  // this pass's own grades. A grade is guarded on this rather than on the live
  // row, because a background refresh (useWords) may have brought in a
  // schedule set elsewhere since — and guarding on that would let the grade
  // through, counting the card twice.
  const shownScheduleRef = useRef(new Map());
  const beginPass = (words, of = (w) => w.next_review_at) => {
    shownScheduleRef.current = new Map(words.map((w) => [w.id, of(w)]));
  };

  // Self-correct if the current queue entry refers to a word no longer in
  // dbWords (e.g. deleted in another tab). Without this the review screen
  // renders blank with no way to progress.
  //
  // In a due pass, also skip a card a background refresh shows was graded
  // elsewhere since the pass began: answering it would only be refused with
  // a 409. This pass's own grades move the snapshot along with the row, so
  // they never trip this; a card refused with a 409 does not, so a later copy
  // of it in the queue is skipped here too.
  useEffect(() => {
    if (stage !== 2) return;
    if (revIdx >= queue.length) return;
    const id = queue[revIdx];
    if (id == null) return;
    const word = dbWords.find((w) => w.id === id);
    // Not while a grade is out: a refresh can bring in the row that grade just
    // wrote, before its reply moves the snapshot, and dropping the card then
    // would make the reply's advance skip the next one too.
    const graded = mode === "due" || mode === "reverse";
    if (word && !(graded && !grading && movedOn(scheduleIn(word, mode === "reverse"), shownScheduleRef.current, id))) return;
    const adjust = queue.slice(0, revIdx).filter((qid) => qid === id).length;
    setQueue((q) => q.filter((qid) => qid !== id));
    if (adjust > 0) setRevIdx((i) => i - adjust);
  }, [stage, revIdx, queue, dbWords, mode, grading]);

  const startReview = (dueWords) => {
    beginPass(dueWords);
    setMode("due");
    setQueue(dueWords.map((w) => w.id));
    setRevIdx(0);
    setShowAnswer(false);
    setGrading(false);
  };

  const startRepeat = (words) => {
    setMode("repeat");
    setQueue(words.map((w) => w.id));
    setRevIdx(0);
    setShowAnswer(false);
    setGrading(false);
  };

  const startReverse = (words) => {
    beginPass(words, (w) => scheduleIn(w, true));
    setMode("reverse");
    setQueue(words.map((w) => w.id));
    setRevIdx(0);
    setShowAnswer(false);
    setGrading(false);
  };

  const startReversePractice = (words) => {
    setMode("reverse-practice");
    setQueue(words.map((w) => w.id));
    setRevIdx(0);
    setShowAnswer(false);
    setGrading(false);
  };

  const startNewReview = (words) => {
    beginPass(words);
    setMode("new");
    setQueue(words.map((w) => w.id));
    setRevIdx(0);
    setShowAnswer(false);
    setGrading(false);
  };

  // Resolves true once the grade has landed, needed no write, or was refused
  // because the card had already been graded. `persist`
  // writes a grade from the new-words pass, which otherwise writes nothing:
  // Again on a word the reader re-added is a real Again. It is not requeued
  // in that pass; the schedule brings it back in the due queue.
  const gradeWord = async (grade, { persist = false } = {}) => {
    const wordId = queue[revIdx];
    const word = dbWords.find((w) => w.id === wordId);
    if (!word) {
      if (wordId !== undefined) {
        const adjust = queue.slice(0, revIdx).filter((qid) => qid === wordId).length;
        setQueue((q) => q.filter((qid) => qid !== wordId));
        if (adjust > 0) setRevIdx((i) => i - adjust);
      }
      setShowAnswer(false);
      return false;
    }
    // Neither pass writes a schedule; a miss just comes round again.
    if (isRepeat || isReversePractice) {
      if (grade < 3) setQueue((q) => [...q, wordId]);
      setRevIdx((i) => i + 1);
      setShowAnswer(false);
      return true;
    }
    if (isNewReview && !persist) {
      // New-word review is a keep/reject pass — Keep and Skip write nothing.
      setRevIdx((i) => i + 1);
      setShowAnswer(false);
      return true;
    }
    setGrading(true);
    try {
      const r = await fetch("/api/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The schedule this tab showed. A card graded since — on the bot, in
        // another tab — no longer matches, and the server refuses rather than
        // grading it a second time from its new schedule.
        // null for a reverse card is "never reviewed in reverse", which the
        // server answers with an insert, so it is sent as is rather than
        // replaced by the live row.
        body: JSON.stringify({
          wordId: word.id,
          grade,
          ...(isGradedReverse && { direction: "reverse" }),
          expectedNextReviewAt: shownScheduleRef.current.has(word.id) ? shownScheduleRef.current.get(word.id) : scheduleOf(word),
        }),
      });
      if (r.status === 409) {
        // Already graded — on the bot, in another tab, or by an earlier
        // answer from this one whose reply was lost. The reply carries the card's current
        // schedule, so this tab catches up and moves past the card without
        // requeueing it: this answer was not counted, and saying it again
        // would only be refused again.
        const { word: current } = await r.json();
        if (current) applySchedule(current);
        setRevIdx((i) => i + 1);
        setShowAnswer(false);
        onGradeStale?.();
        return true;
      }
      if (!r.ok) throw new Error(`grade failed: ${r.status}`);
      const { word: updated } = await r.json();
      if (updated) {
        applySchedule(updated);
        // A card failed here comes back in this pass, guarded on its new schedule.
        const next = isGradedReverse ? updated.reverse?.next_review_at : updated.next_review_at;
        if (next) shownScheduleRef.current.set(wordId, next);
      }
      if (grade < 3 && !isNewReview) setQueue((q) => [...q, wordId]);
      setRevIdx((i) => i + 1);
      setShowAnswer(false);
      return true;
    } catch (e) {
      // The card stays put, which on its own reads as a button that did
      // nothing. The caller says so on screen.
      reportClientError("grade word", e);
      onGradeError?.(e);
      return false;
    }
    finally { setGrading(false); }
  };

  const removeWordFromQueue = (id) => {
    const queueIndices = [];
    queue.forEach((qid, i) => { if (qid === id) queueIndices.push(i); });
    const revIdxAdjust = queueIndices.filter((i) => i < revIdx).length;
    const wasCurrent = queue[revIdx] === id;
    setQueue((prev) => prev.filter((qid) => qid !== id));
    if (revIdxAdjust > 0) setRevIdx((i) => i - revIdxAdjust);
    if (wasCurrent) setShowAnswer(false);
    return { queueIndices, revIdxAdjust };
  };

  const restoreWordInQueue = (id, queueIndices, revIdxAdjust) => {
    setQueue((prev) => {
      const restored = [...prev];
      for (const idx of queueIndices) {
        restored.splice(Math.min(idx, restored.length), 0, id);
      }
      return restored;
    });
    if (revIdxAdjust > 0) setRevIdx((i) => i + revIdxAdjust);
  };

  const reset = () => {
    setQueue([]);
    setRevIdx(0);
    setShowAnswer(false);
    setGrading(false);
    setMode("due");
  };

  return {
    queue, revIdx, setRevIdx, showAnswer, setShowAnswer, grading, mode, isRepeat, isNewReview, isReverse, isReversePractice,
    startReview, startRepeat, startReverse, startReversePractice, startNewReview, gradeWord, removeWordFromQueue, restoreWordInQueue, reset,
  };
}

// The schedule a pass grades: the forward one on the row, or the reverse
// card's — null for a word never reviewed in reverse.
function scheduleIn(w, reverse) {
  return reverse ? (w.reverse?.next_review_at ?? null) : w.next_review_at;
}

// Whether a card's schedule is no longer the one a pass first showed. Compared
// as instants: the row and the snapshot may spell the same time differently.
// A card the pass never snapshotted has not moved on; one it snapshotted as
// null (a reverse card not yet reviewed) has, once it has any schedule.
function movedOn(current, shownSchedules, id) {
  if (!shownSchedules.has(id)) return false;
  const shown = shownSchedules.get(id);
  if (shown == null || current == null) return (shown ?? null) !== (current ?? null);
  return new Date(current).getTime() !== new Date(shown).getTime();
}
