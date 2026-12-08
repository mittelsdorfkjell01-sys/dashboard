import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { avatarColor, commentThreads, initials, relativeTime, relativeTimeShort, sortThreads, type CommentThread, type FeedPost } from "../lib/communityFeed";
import InlineTipComposer from "./InlineTipComposer";
import UpvoteButton from "./UpvoteButton";
import { ApiError, deleteOwnTip, editOwnTip, reportTip, type TipItem } from "../lib/api";
import { forgetWithdrawToken, withdrawToken } from "../lib/withdrawTokens";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { t } from "i18next";

const INITIAL_VISIBLE = 6;
const PAGE_SIZE = 6;

/**
 * Kommentare als redaktionelle Zeilenliste — keine separate Overlay-Ansicht
 * mehr: das war eine zweite Implementierung derselben Daten (Card-Grid statt
 * Zeilen) für exakt dieselbe Liste, die hier schon vollständig sichtbar ist.
 * Antworten passiert inline pro Thread; ab `INITIAL_VISIBLE` Threads blendet
 * ein "weitere laden"-Link den Rest lokal ein (Daten sind bereits geladen).
 */
export default function SpotCommentBox({ spotId, posts, onPosted, onRemoved, onEdited, loading = false, error = null }: { spotId?: string; posts: FeedPost[]; onPosted?: (tip?: TipItem) => void; onRemoved?: (id: string) => void; onEdited?: (tip: TipItem) => void; loading?: boolean; error?: string | null }) {
  const [sort, setSort] = useState<"relevant" | "newest">("relevant");
  const threads = sortThreads(commentThreads(posts), sort);
  const [visible, setVisible] = useState(INITIAL_VISIBLE);
  const shown = threads.slice(0, visible);

  return <section aria-labelledby="spot-comments-title" className="flex min-w-0 flex-col lg:h-full">
    <div className="flex min-w-0 items-baseline justify-between gap-4">
      <h2 id="spot-comments-title" className="text-ui font-semibold text-ink">{t("comments.title")}</h2>
      {/* Relevance leads, but recency has to stay one tap away: on a spot page
          a note about a new fence at the launch is worth more than a beloved
          comment from four seasons ago, and only the reader knows which they
          came for. */}
      {threads.length > 1 && (
        <button
          type="button"
          onClick={() => setSort((mode) => (mode === "relevant" ? "newest" : "relevant"))}
          className="min-h-8 shrink-0 text-caption font-medium text-muted transition-colors hover:text-ink"
        >
          {sort === "relevant" ? "Neueste zuerst" : "Relevanteste zuerst"}
        </button>
      )}
    </div>
    <div className="min-h-0 flex-1 lg:mt-2 lg:overflow-y-auto lg:pr-2">
      <div className="mt-7 lg:mt-2">
        {loading && threads.length === 0 ? <CommentSkeleton /> : error && threads.length === 0 ? <div role="alert" className="py-8 text-body text-muted">{t("comments.loadFailed")} <button type="button" onClick={() => onPosted?.()} className="font-medium text-accent underline">{t("comments.retry")}</button></div> : threads.length === 0 ? <div className="py-8"><p className="text-body font-semibold text-ink">{t("comments.emptyTitle")}</p><p className="mt-2 text-ui leading-relaxed text-muted">{t("comments.emptyBody")}</p></div> : <div className="space-y-7">
          {shown.map(thread => <ThreadRow key={thread.comment.id} thread={thread} spotId={spotId} onPosted={onPosted} onRemoved={onRemoved} onEdited={onEdited} />)}
        </div>}
      </div>
      {visible < threads.length && <button type="button" onClick={() => setVisible(v => v + PAGE_SIZE)} className="mt-6 min-h-11 self-start text-ui font-medium text-accent transition-colors hover:text-accent-hover">{t("ui.moreComments", { count: threads.length - visible })}</button>}
    </div>
    <div className="mx-auto mt-6 w-full max-w-[420px] shrink-0"><InlineTipComposer spotId={spotId} onPosted={onPosted} autoFocus={false} compact draftKey={`spot-comment:${spotId ?? "unknown"}`} /></div>
  </section>;
}

function ThreadRow({ thread, spotId, onPosted, onRemoved, onEdited }: { thread: CommentThread; spotId?: string; onPosted?: (tip?: TipItem) => void; onRemoved?: (id: string) => void; onEdited?: (tip: TipItem) => void }) {
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [repliesOpen, setRepliesOpen] = useState(false);
  const { comment, replies } = thread;
  const parentTipId = comment.kind === "tip" ? comment.id.replace(/^tip:/, "") : undefined;

  // Every row offers "Antworten", and every reply lands on the thread's root —
  // the backend flattens a reply-to-a-reply onto its parent anyway, so a deeper
  // indent would promise a nesting that does not exist. Replying to someone
  // further down just addresses them by name, which is what Instagram does too.
  const composer = (name: string) => (
    <div className="ml-11 mt-2 max-w-[420px]">
      <InlineTipComposer
        spotId={spotId}
        parentId={parentTipId}
        replyToName={name}
        onPosted={(tip) => { onPosted?.(tip); setReplyTo(null); }}
        onCancel={() => setReplyTo(null)}
      />
    </div>
  );

  return <article className="min-w-0">
    <CommentRow post={comment} onChanged={() => onPosted?.()} onRemoved={onRemoved} onEdited={onEdited} onReply={() => { setRepliesOpen(true); setReplyTo(comment.authorName || "Anonym"); }} />
    {replyTo === (comment.authorName || "Anonym") && composer(comment.authorName || "Anonym")}
    {/* Replies stay folded away. An open thread pushes the next comment off
        the screen, and most readers are scanning top-level comments, not
        following one conversation. */}
    {replies.length > 0 && !repliesOpen && (
      <button
        type="button"
        onClick={() => setRepliesOpen(true)}
        className="-mb-1.5 ml-11 mt-0.5 flex min-h-11 items-center gap-2 text-caption font-medium text-muted transition-colors hover:text-ink"
      >
        <span aria-hidden className="h-px w-6 bg-line" />
        {t("comments.showReplies", { count: replies.length })}
      </button>
    )}
    {/* Replies sit indented under the parent's text column (avatar 32px +
        12px gap = ml-11), the way a feed shows them. No thread rail and no
        elbow: the indent alone says "this answers the comment above". */}
    {replies.length > 0 && repliesOpen && <div className="ml-11 mt-3 space-y-3">
      {replies.map(reply => <div key={reply.id}>
        <CommentRow post={reply} compact onChanged={() => onPosted?.()} onRemoved={onRemoved} onEdited={onEdited} onReply={() => setReplyTo(reply.authorName || "Anonym")} />
        {replyTo === (reply.authorName || "Anonym") && composer(reply.authorName || "Anonym")}
      </div>)}
      <button
        type="button"
        onClick={() => setRepliesOpen(false)}
        className="-mt-1.5 flex min-h-11 items-center gap-2 text-caption font-medium text-muted transition-colors hover:text-ink"
      >
        <span aria-hidden className="h-px w-6 bg-line" />
        {t("comments.hideReplies")}
      </button>
    </div>}
  </article>;
}

/** A single comment in the grammar people know from a social feed: a round
 *  avatar, the author's name running inline with what they wrote, and one
 *  small muted line of actions underneath.
 *
 *  Name and text share a paragraph rather than sitting on two lines. A short
 *  comment is the common case — "Stimmt, bei Niedrigwasser" — and giving it a
 *  headline of its own turned every one of those into a three-line block.
 *
 *  Edit, delete and report hide behind a "…" menu. They are rare, and spelling
 *  all three out under every comment made the list read as a settings screen.
 *  Reply and the vote stay visible, because those are the two things people
 *  actually come to do.
 *
 *  Deleting asks once, inline, rather than through a browser dialog: a native
 *  `confirm()` cannot be styled, cannot be dismissed by tapping away, and on
 *  iOS takes the page's scroll position with it.
 */
function CommentRow({ post, compact = false, onChanged, onRemoved, onEdited, onReply }: { post: FeedPost; compact?: boolean; onChanged?: () => void; onRemoved?: (id: string) => void; onEdited?: (tip: TipItem) => void; onReply?: () => void }) {
  const anonymous = !post.authorName || post.authorName === "Anonym";
  const rawId = post.id.replace(/^(tip|rating):/, "");
  const isComment = post.kind === "tip";
  // Two ways to own a comment: the account that wrote it, or — for one posted
  // without an account — the one-time secret this device kept. Anonymous
  // authors may withdraw, but not rewrite: an edit needs an identity to stay
  // accountable to, and a secret in localStorage is not one.
  const token = isComment ? withdrawToken(rawId) : null;
  const canEdit = isComment && post.viewerIsAuthor;
  const canDelete = canEdit || Boolean(token);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.text ?? "");
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reported, setReported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Optimistic delete: the row folds shut at once and is only taken out of
  // the list once the server agrees; a refusal unfolds it with the reason.
  const [removing, setRemoving] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const desktop = useDesktopViewport("(min-width: 640px)");

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      // Only the popover closes on an outside click; the sheet has its own
      // backdrop, and this listener would fight it.
      if (!desktop) return;
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, desktop]);

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      after?.();
      onChanged?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("comments.failed"));
    } finally {
      setBusy(false);
    }
  };

  // 44px tap height in a 32px row: `-my-1.5` gives the extra back, so the
  // compact meta line keeps its rhythm.
  const meta = "-my-1.5 min-h-11 text-caption font-medium text-muted transition-colors hover:text-ink disabled:opacity-50";
  const menuItem = "flex w-full items-center px-3 py-2 text-left text-caption text-ink transition-colors hover:bg-band";
  const avatar = compact ? "h-7 w-7" : "h-8 w-8";

  // One list of actions, shown either in the desktop popover or the phone
  // sheet. Written once so the two shapes can never drift apart.
  const actions = canEdit || canDelete ? (
    <>
      {canEdit && (
        <button type="button" role="menuitem" className={menuItem} onClick={() => { setDraft(post.text ?? ""); setEditing(true); setMenuOpen(false); }}>{t("comments.edit")}</button>
      )}
      <button type="button" role="menuitem" className={`${menuItem} text-danger`} onClick={() => { setConfirming(true); setMenuOpen(false); setError(null); }}>
        {canEdit ? t("comments.delete") : t("comments.withdraw")}
      </button>
    </>
  ) : reported ? (
    <span className={`${menuItem} text-muted`}>{t("comments.reported")}</span>
  ) : (
    <button type="button" role="menuitem" className={menuItem} disabled={busy} onClick={() => { setMenuOpen(false); void run(() => reportTip(rawId), () => setReported(true)); }}>{t("comments.report")}</button>
  );

  return <div className="swd-collapse" data-gone={removing} aria-hidden={removing || undefined}><div className={`grid min-w-0 gap-x-3 ${post.kind !== "photo" ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-[auto_minmax(0,1fr)]"}`}>
    <span aria-hidden className={`grid shrink-0 place-items-center self-start rounded-full text-caption font-semibold ${avatar} ${anonymous ? "bg-band text-muted" : "text-white"}`} style={anonymous ? undefined : { backgroundColor: avatarColor(post.authorName) }}>{anonymous ? "?" : initials(post.authorName)}</span>
    <div className="min-w-0">
      {editing ? (
        <form
          className="max-w-[420px]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.trim()) return;
            void run(async () => {
              const updated = await editOwnTip(rawId, { body: draft });
              onEdited?.(updated);
            }, () => setEditing(false));
          }}
        >
          <label className="sr-only" htmlFor={`edit-${rawId}`}>{t("comments.editLabel")}</label>
          <textarea
            id={`edit-${rawId}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && draft.trim() && !busy) {
                e.preventDefault();
                (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
              }
            }}
            maxLength={4000}
            rows={3}
            autoFocus
            className="comment-field w-full resize-none rounded-card border border-line bg-page p-3 text-body text-ink focus:outline-none sm:text-ui"
          />
          <div className="mt-1 flex items-center gap-4">
            <button type="submit" disabled={busy || !draft.trim()} className="min-h-8 text-caption font-semibold text-accent disabled:opacity-50">{t("comments.save")}</button>
            <button type="button" disabled={busy} onClick={() => { setDraft(post.text ?? ""); setEditing(false); setError(null); }} className={meta}>{t("comments.cancel")}</button>
          </div>
        </form>
      ) : (
        <p className="whitespace-pre-line break-words text-ui leading-relaxed text-ink-soft">
          <strong className="mr-1.5 font-semibold text-ink">{anonymous ? t("comments.anonymous") : post.authorName}</strong>
          {post.title && <span className="mr-1.5 font-semibold text-ink">{post.title}</span>}
          {post.text}
        </p>
      )}

      <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3">
        <time className="text-caption text-muted" dateTime={post.createdAt} title={relativeTime(post.createdAt)}>{relativeTimeShort(post.createdAt)}</time>
        {post.editedAt && (
          <span className="text-caption text-muted" title={t("comments.editedAt", { time: relativeTime(post.editedAt) })}>{t("comments.edited")}</span>
        )}
        {isComment && onReply && !editing && (
          <button type="button" onClick={onReply} className={meta}>{t("comments.reply")}</button>
        )}
        {/* Every comment has a menu: your own offers edit and delete, anyone
            else's offers Melden. Gating the whole menu on ownership — which an
            earlier pass did — quietly removed the only way to report. */}
        {isComment && !editing && (
          confirming ? (
            <>
              <span className="text-caption text-ink">{t("comments.confirmDelete")}</span>
              <button type="button" disabled={busy} onClick={() => {
                setRemoving(true);
                void run(async () => {
                  try {
                    await deleteOwnTip(rawId, token);
                  } catch (e) {
                    setRemoving(false);
                    setConfirming(false);
                    throw e;
                  }
                  forgetWithdrawToken(rawId);
                  onRemoved?.(rawId);
                });
              }} className="min-h-8 text-caption font-semibold text-danger disabled:opacity-50">{t("comments.yesDelete")}</button>
              <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={meta}>{t("comments.cancel")}</button>
            </>
          ) : (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-expanded={menuOpen}
                aria-label={t("comments.moreActions")}
                className={`${meta} -mr-3 min-w-11 px-1 tracking-widest`}
              >
                ···
              </button>
              {menuOpen && (desktop ? (
                /* Desktop: a small popover anchored to the trigger's right
                   edge — the trigger sits at the end of the meta row, so a
                   left-anchored menu ran off the column. */
                <div role="menu" className="absolute right-0 top-full z-10 mt-1 min-w-[10rem] overflow-hidden rounded-card border border-line bg-surface shadow-card">
                  {actions}
                </div>
              ) : (
                /* Phone: a sheet from the bottom edge, which is where a thumb
                   is and where this gesture leads in every app people already
                   use. A popover pinned to a 12px glyph halfway up a scrolling
                   list is a desktop idea. Rendered as one variant, never two
                   behind CSS — a hidden copy keeps its listeners and has
                   already cost this app a bug. */
                createPortal(
                  <div className="fixed inset-0 z-modal flex flex-col justify-end">
                    <button
                      type="button"
                      aria-label={t("comments.closeMenu")}
                      onClick={() => setMenuOpen(false)}
                      className="absolute inset-0 bg-ink/30"
                    />
                    <div
                      role="menu"
                      className="relative mx-3 mb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-hidden rounded-card bg-surface shadow-float"
                    >
                      {actions}
                      <button
                        type="button"
                        onClick={() => setMenuOpen(false)}
                        className={`${menuItem} justify-center border-t border-line font-medium`}
                      >
                        {t("comments.cancel")}
                      </button>
                    </div>
                  </div>,
                  document.body,
                )
              ))}
            </div>
          )
        )}
      </div>
      {error && <p role="alert" className="text-caption text-danger">{error}</p>}
    </div>
    {/* The vote stands in its own column at the right edge, as in a feed.
        In the action row it made time · vote · Antworten · … wider than a
        reply's column (246px against 189px at 320), and the row broke. */}
    {post.kind !== "photo" && <div className="-mr-2 -mt-1.5 self-start"><UpvoteButton kind={post.kind} id={rawId} count={post.upvotes} active={post.viewerUpvoted} stacked /></div>}
  </div></div>;
}

function CommentSkeleton() { return <div role="status" aria-live="polite" className="space-y-7 py-2"><span className="sr-only">{t("comments.loading")}</span><div aria-hidden className="h-16 animate-pulse rounded-card bg-band"/><div aria-hidden className="h-16 animate-pulse rounded-card bg-band"/><div aria-hidden className="h-16 animate-pulse rounded-card bg-band"/></div>; }
