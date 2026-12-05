// Merges the three separate community endpoints (ratings, tips, images) into
// one chronological feed, client-side — there is no unified "post" endpoint
// on the backend (and this sprint adds none), so a "post" is a view built by
// joining what's already there:
//
//  - A rating (stars + free-text "conditions") or a tip (free-text "body")
//    is the post's text half.
//  - An uploaded image is attached to whichever rating/tip has the same
//    `credit`/author name and was created within a few minutes of it (the
//    composer submits both in one action) — a best-effort join, since images
//    have no real foreign key back to a rating or tip. An image that matches
//    nothing becomes its own photo-only post (older, gallery-only uploads
//    still show up in the feed instead of disappearing).
//  - A visit date has no backend column either, so the composer encodes it as
//    a leading `[besucht:YYYY-MM-DD]` marker in the same free-text field;
//    `parsePostText` strips it back out for display.

import type { CommunityImage, RatingItem, TipItem } from "./api";
import { currentLocale, pick } from "./i18n/locale";

export type FeedPostKind = "rating" | "tip" | "photo";

export interface FeedPost {
  id: string; // unique across kinds: "rating:<id>" | "tip:<id>" | "photo:<id>"
  kind: FeedPostKind;
  authorName: string;
  createdAt: string;
  visitedAt: string | null; // "YYYY-MM-DD", from the encoded marker
  stars: number | null;
  skillLevel: string | null;
  sport: string | null;
  text: string | null;
  title: string | null;
  photo: CommunityImage | null;
  /** For a reply, the `id` of the FeedPost it answers (`tip:<parent>`); null
   *  for top-level posts. Only tips can be replies. */
  parentId: string | null;
  /** Image id to route "melden" to — only photo-bearing posts have anything
   *  reportable (there's no report endpoint for ratings/tips). */
  reportImageId: string | null;
  upvotes: number;
  viewerUpvoted: boolean;
  /** The signed-in viewer wrote this post. Only own *comments* can be deleted
   *  by their author; ratings and photos go through the operator. */
  viewerIsAuthor: boolean;
  /** Set once the author changed the text — the feed shows a marker. */
  editedAt?: string | null;
  /** "pending" means it is held for review and only its author is told. */
  status?: string;
}

/** A top-level comment together with its replies (oldest first). */
export interface CommentThread {
  comment: FeedPost;
  replies: FeedPost[];
}

/**
 * Groups the feed's text posts into single-level threads: each top-level
 * comment (a post with text and no `parentId`) with its replies attached,
 * oldest reply first. Photo-only posts and orphan replies are ignored.
 */
export function commentThreads(posts: FeedPost[]): CommentThread[] {
  const tops = posts.filter((p) => p.text && !p.parentId);
  const byParent = new Map<string, FeedPost[]>();
  for (const p of posts) {
    if (p.text && p.parentId) {
      const list = byParent.get(p.parentId) ?? [];
      list.push(p);
      byParent.set(p.parentId, list);
    }
  }
  return tops.map((comment) => ({
    comment,
    replies: (byParent.get(comment.id) ?? []).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    ),
  }));
}

/** How a thread ranks when the list is sorted by relevance.
 *
 * Two things decide it: how much the comment earned, and how long ago. The
 * earnings are upvotes plus replies, with a reply counted double — writing one
 * costs more than tapping an arrow, so it says more about whether a comment was
 * worth reading. The age divides that, which is the shape Hacker News and
 * Reddit use and the reason neither of them freezes on the same top post.
 *
 * The exponent is the whole argument. At 1.0 a comment from this morning beats
 * anything older no matter what it says, which is just "newest" wearing a
 * different name. At 0 nothing ever moves again and the first popular comment
 * owns the spot forever. 0.4 sits where a year-old comment with real agreement
 * still outranks a fresh empty one, while a day-old comment with two replies
 * climbs past a two-year-old with three upvotes.
 *
 * That matters more here than on a social feed: conditions change. A note about
 * a new fence at the launch is worth more than a beloved comment from 2019, and
 * the decay is what lets it overtake.
 *
 * Deliberately not personalised and not hidden — the same order for everyone,
 * computed from two numbers anyone can see on the row.
 */
export function threadRelevance(thread: CommentThread, now: number = Date.now()): number {
  const earned = (thread.comment.upvotes ?? 0) + thread.replies.length * 2;
  const posted = Date.parse(thread.comment.createdAt);
  const ageHours = Number.isFinite(posted) ? Math.max(0, (now - posted) / 3_600_000) : 0;
  return (earned + 1) / Math.pow(ageHours + 2, 0.4);
}

/** Threads in the order a reader should meet them.
 *
 * "newest" is a plain reverse-chronological list. "relevant" ranks by
 * :func:`threadRelevance` and falls back to recency on a tie, so two untouched
 * comments still come out newest-first instead of in whatever order the server
 * happened to send.
 */
export function sortThreads(
  threads: CommentThread[],
  mode: "relevant" | "newest",
  now: number = Date.now(),
): CommentThread[] {
  const byNewest = (a: CommentThread, b: CommentThread) =>
    b.comment.createdAt.localeCompare(a.comment.createdAt);
  if (mode === "newest") return [...threads].sort(byNewest);
  return [...threads].sort((a, b) => {
    const diff = threadRelevance(b, now) - threadRelevance(a, now);
    return Math.abs(diff) < 1e-9 ? byNewest(a, b) : diff;
  });
}

const VISIT_MARKER_RE = /^\[besucht:(\d{4}-\d{2}-\d{2})\]\s*/;

export function encodeVisitDate(visitedAt: string, text: string): string {
  return visitedAt ? `[besucht:${visitedAt}] ${text}` : text;
}

export function parsePostText(raw: string): { visitedAt: string | null; text: string } {
  const m = raw.match(VISIT_MARKER_RE);
  if (!m) return { visitedAt: null, text: raw };
  return { visitedAt: m[1], text: raw.slice(m[0].length) };
}

// A photo uploaded as part of the same composer submission as a rating/tip
// lands within seconds of it — 5 minutes gives slow uploads room without
// risking a match against an unrelated, later post by the same name.
const MATCH_WINDOW_MS = 5 * 60 * 1000;

function closestMatch(images: CommunityImage[], authorName: string, createdAt: string): number {
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return -1;
  let bestIndex = -1;
  let bestDelta = Infinity;
  images.forEach((img, i) => {
    if (img.credit !== authorName) return;
    const it = new Date(img.created_at).getTime();
    if (Number.isNaN(it)) return;
    const delta = Math.abs(it - t);
    if (delta <= MATCH_WINDOW_MS && delta < bestDelta) {
      bestDelta = delta;
      bestIndex = i;
    }
  });
  return bestIndex;
}

export function mergeFeed({
  ratings,
  tips,
  images,
}: {
  ratings: RatingItem[];
  tips: TipItem[];
  images: CommunityImage[];
}): FeedPost[] {
  const remaining = [...images];
  const take = (authorName: string, createdAt: string): CommunityImage | null => {
    const i = closestMatch(remaining, authorName, createdAt);
    return i === -1 ? null : remaining.splice(i, 1)[0];
  };

  const fromRatings: FeedPost[] = ratings.map((r) => {
    const { visitedAt, text } = parsePostText(r.conditions);
    const photo = take(r.author_name, r.created_at);
    return {
      id: `rating:${r.id}`,
      kind: "rating",
      authorName: r.author_name,
      createdAt: r.created_at,
      visitedAt,
      stars: r.stars,
      skillLevel: r.skill_level,
      sport: r.sport,
      text: text || null,
      title: null,
      photo,
      parentId: null,
      reportImageId: photo?.id ?? null,
      upvotes: r.upvotes ?? 0,
      viewerUpvoted: r.viewer_upvoted ?? false,
      viewerIsAuthor: false,
    };
  });

  const fromTips: FeedPost[] = tips.map((t) => {
    const { visitedAt, text } = parsePostText(t.body);
    const photo = take(t.author_name, t.created_at);
    return {
      id: `tip:${t.id}`,
      kind: "tip",
      authorName: t.author_name,
      createdAt: t.created_at,
      visitedAt,
      stars: null,
      skillLevel: null,
      sport: null,
      text: text || null,
      title: t.title ?? null,
      photo,
      parentId: t.parent_id ? `tip:${t.parent_id}` : null,
      reportImageId: photo?.id ?? null,
      upvotes: t.upvotes ?? 0,
      viewerUpvoted: t.viewer_upvoted ?? false,
      viewerIsAuthor: t.viewer_is_author ?? false,
      editedAt: t.edited_at ?? null,
      status: t.status ?? "published",
    };
  });

  const fromPhotos: FeedPost[] = remaining.map((img) => ({
    id: `photo:${img.id}`,
    kind: "photo",
    authorName: img.credit ?? "Anonym",
    createdAt: img.created_at,
    visitedAt: null,
    stars: null,
    skillLevel: null,
    sport: null,
    text: null,
    title: null,
    photo: img,
    parentId: null,
    reportImageId: img.id,
    upvotes: 0,
    viewerUpvoted: false,
    viewerIsAuthor: false,
  }));

  return [...fromRatings, ...fromTips, ...fromPhotos];
}

export type FeedSort = "newest" | "helpful";

/** Sorts a merged feed by post date (default) or by a client-side "helpful"
 *  vote count (see the `usePersistedState`-backed counts in SpotCommunity —
 *  there's no backend counter for this, so it's per-browser, not global). */
export function sortFeed(posts: FeedPost[], sort: FeedSort, helpfulCounts: Record<string, number>): FeedPost[] {
  return [...posts].sort((a, b) => {
    if (sort === "helpful") {
      const diff = (helpfulCounts[b.id] ?? 0) - (helpfulCounts[a.id] ?? 0);
      if (diff !== 0) return diff;
    }
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

// --- presentation helpers ----------------------------------------------------

const AVATAR_PALETTE = ["#241C17", "#514942", "#4A8159", "#E0823C", "#3D332C", "#7A6F66"];

export function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Deterministic background color for the initials avatar, from a fixed
 *  palette keyed by a hash of the name — never an uploaded profile photo. */
export function avatarColor(name: string): string {
  return AVATAR_PALETTE[hashString(name) % AVATAR_PALETTE.length];
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const MONTHS_FULL_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MONTHS_FULL_DE = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

/** "War am 14. Juli hier" — the visit date is more relevant than the post
 *  date for a spot report, so it gets the prominent phrasing. */
export function formatVisitDate(dateStr: string): string {
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return "";
  return pick(
    `War am ${dt.getDate()}. ${MONTHS_FULL_DE[dt.getMonth()]} hier`,
    `Was here on ${dt.getDate()} ${MONTHS_FULL_EN[dt.getMonth()]}`,
  );
}

/** "vor 3 Tagen" — the post date, shown small/secondary next to the visit date. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor((now.getTime() - then) / 60000);
  const en = currentLocale() === "en";
  const ago = (n: number, one: string, many: string, enOne: string, enMany: string) =>
    en ? `${n} ${n === 1 ? enOne : enMany} ago` : `vor ${n} ${n === 1 ? one : many}`;
  if (minutes < 1) return en ? "just now" : "gerade eben";
  if (minutes < 60) return en ? `${minutes} min ago` : `vor ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return en ? `${hours} h ago` : `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days < 7) return ago(days, "Tag", "Tagen", "day", "days");
  if (days < 30) return ago(Math.floor(days / 7), "Woche", "Wochen", "week", "weeks");
  if (days < 365) return ago(Math.floor(days / 30), "Monat", "Monaten", "month", "months");
  return ago(Math.floor(days / 365), "Jahr", "Jahren", "year", "years");
}

/** The feed's compact age — "5 Min.", "3 Std.", "2 Tg.", "3 Wo.", "4 Mon.",
 *  "1 J." — for the comment action row, where "vor 3 Monaten" alone took a
 *  third of a reply's width. Pair it with `relativeTime` as the full reading
 *  (title / tooltip). */
export function relativeTimeShort(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor((now.getTime() - then) / 60000);
  const en = currentLocale() === "en";
  if (minutes < 1) return en ? "now" : "jetzt";
  if (minutes < 60) return `${minutes} ${en ? "min" : "Min."}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${en ? "h" : "Std."}`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${en ? "d" : "Tg."}`;
  if (days < 30) return `${Math.floor(days / 7)} ${en ? "wk" : "Wo."}`;
  if (days < 365) return `${Math.floor(days / 30)} ${en ? "mo" : "Mon."}`;
  return `${Math.floor(days / 365)} ${en ? "y" : "J."}`;
}
