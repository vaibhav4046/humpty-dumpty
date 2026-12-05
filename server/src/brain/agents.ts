import type { CandidateProfile, ChatEvent, ChatMessage, HeardChange, HiringBrief, User } from '../../../shared/types.ts';
import type { Db } from '../db.ts';
import { completeJson, llmReadyFor, streamChat } from '../llm.ts';
import type { LlmMessage, LlmTarget } from '../llm.ts';
import { llmFor } from '../userllm.ts';
import * as repo from '../repo.ts';
import { hash32, joinList } from '../text.ts';
import {
  BRIEF_ORDER, briefCompleteness, briefFilled, briefForPrompt, confirmInferred, confirmQuestion, draftPitch, extractBriefPatch, mergeBrief, nextBriefField,
} from './brief.ts';
import type { BriefField } from './brief.ts';
import { applyBriefEdits } from './edits.ts';
import { diffProfile } from './heard.ts';
import { hasOps } from './intent.ts';
import {
  FIELD_ORDER, applyTurn, interpretTurn, isFilled, mergeProfile, nextField, profileForPrompt,
} from './profile.ts';
import type { ProfileField } from './profile.ts';
import { sanitizeBriefPatch, sanitizeProfilePatch } from './sanitize.ts';

const HUMPTY_QUESTIONS: Record<ProfileField, string[]> = {
  role: ['First things first: what do you do right now, and where?', 'Let us start simple. What is your current role?'],
  years: ['How many years have you been doing this kind of work?', 'Roughly how long have you been at it?'],
  skills: ['What are you best at? Name the tools, languages or skills a new team should hire you for.', 'Which skills or tools would you put at the top of your list?'],
  goals: ['What would make a move worth it for you? Growth, team, mission, pay, anything.', 'What do you want your next role to give you that this one does not?'],
  where: ['Where are you based, and do you want remote, hybrid or in the office?', 'Which city are you in, and how do you like to work: remote, hybrid or office?'],
  salary: ['What pay range would get you to say yes? A rough number is fine.', 'Roughly what salary are you aiming for?'],
  dealbreakers: ['Is anything an instant no? On-call, long commutes, agencies, anything at all.', 'Any dealbreakers I should know about?'],
  openness: ['Last one: are you actively looking, or just open to the right thing?', 'Final question: are you hunting right now, or only curious about the right offer?'],
};

/** shown when a question was not answered, so the person knows exactly what format helps */
const HUMPTY_HINTS: Partial<Record<ProfileField, string>> = {
  salary: "Say a number like '£70k' or '70-85k', or say 'prefer not to say' and I will leave pay out.",
  years: "A number is fine, for example '6 years'.",
  openness: "Say 'actively looking', 'open to the right thing' or 'not looking'.",
  where: "A city and a work style is fine, for example 'Leeds, hybrid'.",
};

const DUMPTY_QUESTIONS: Record<BriefField, string[]> = {
  role: ['Tell me about the role: what will this person own, and why does it exist? Pasting a job description works too.', 'Who do you need? Describe the role or paste the job description.'],
  skills: ['What are the must-haves? Name the three things this person absolutely needs to have done.', 'Which skills or experiences are non-negotiable, and which are just nice to have?'],
  level: ['How senior should they be, or how many years of experience?', 'What level are you hiring at: junior, mid, senior, staff or lead?'],
  where: ['Where will they work: remote, hybrid, or a specific city?', 'Location and working style: remote, hybrid or on-site?'],
  comp: ['What is the pay range? Mention equity too, if there is any.', 'What can you offer: salary range and equity?'],
  team: ['Which team will they join, and who will they report to?', 'Who will this person work with day to day, and who is their manager?'],
  whyOpen: ['Why is this role open now: growth, a new product, or a backfill?', 'What made you open this role now?'],
  process: ['What are the interview steps, in order?', 'Walk me through your interview process, step by step.'],
  signals: ['Any signals that tell you someone is great, or red flags to avoid? Reference profiles help too.', 'What does a great hire look like, and what would make you pass?'],
  extras: ['Any nice-to-haves, or hard dealbreakers I should know about?', 'Anything that would be a bonus, or an absolute no?'],
  pitch: ['Last thing: how would you sell this role to a candidate in two sentences? Say "draft it" and I will write one.', 'How should I pitch this role to candidates? Or say "draft it" and I will propose one.'],
};

const pick = (arr: string[], seed: string): string => arr[hash32(seed) % arr.length];

/** The next question: a confirmation of guessed must-haves comes before the generic must-haves question, and a drafted pitch is offered for a yes. */
function askFor(b: HiringBrief, next: BriefField, seed: string): string {
  if (next === 'skills') { const q = confirmQuestion(b); if (q) return q; }
  if (next === 'pitch' && b.pitchDrafted && b.pitch) return `Here is a pitch I drafted: "${b.pitch}" Shall I use it, or how would you put it?`;
  return pick(DUMPTY_QUESTIONS[next], seed);
}

export interface AgentCtx { db: Db }

function toLlm(system: string, hist: ChatMessage[], user: string): LlmMessage[] {
  return [
    { role: 'system', content: system },
    ...hist.slice(-8).map((m): LlmMessage => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text })),
    { role: 'user', content: user },
  ];
}

async function* chunkText(text: string): AsyncGenerator<string> {
  for (const w of text.split(/(\s+)/)) if (w) yield w;
}

/** Stream an LLM reply, falling back to `fallback` when the model is down or errors before the first token (or when `useLlm` is false: exact statements of what changed must not be paraphrased). */
async function* reply(messages: LlmMessage[], fallback: string, useLlm: boolean, target: LlmTarget): AsyncGenerator<string> {
  if (useLlm && llmReadyFor(target)) {
    let got = false;
    let buf = '';
    try {
      for await (const t of streamChat(messages, { temperature: 0.7, maxTokens: 160, target })) {
        buf += t;
        if (!got && /^\s*<think>/.test(buf) && !buf.includes('</think>')) continue; // swallow thinking preamble
        got = true;
        const clean = buf.replace(/<think>[\s\S]*?<\/think>/g, '');
        if (clean) { yield clean; buf = ''; }
      }
      if (got) return;
    } catch {
      if (got) return;
    }
  }
  yield* chunkText(fallback);
}

function tidy(s: string): string {
  return s.replace(/\*\*|__|`|#+\s/g, '').replace(/\s+\n/g, '\n').trim();
}

// ---------------- Humpty ----------------

function humptyAck(heard: HeardChange[], seed: string): string {
  const bits: string[] = [];
  const get = (f: string): HeardChange | undefined => heard.find((h) => h.field === f);
  const title = get('currentTitle');
  if (title?.after) bits.push(pick([`A ${title.after}, lovely.`, `${title.after}, got it.`], seed));
  const years = get('yearsExperience');
  if (years?.after) bits.push(`${years.after} years, noted.`);
  const skills = get('skills');
  if (skills && Array.isArray(skills.after)) {
    const added = skills.after.filter((s) => !Array.isArray(skills.before) || !skills.before.includes(s));
    if (added.length) bits.push(`${joinList(added, 3)}: strong toolbox.`);
  }
  const pay = get('salary');
  if (pay?.after) bits.push(pay.after === 'prefer not to say' ? 'Pay stays private.' : `Pay noted: ${pay.after}.`);
  const loc = get('location');
  if (loc?.after) bits.push(`${loc.after}, got it.`);
  const mode = get('remoteModes') ?? get('remotePref');
  if (mode?.after) bits.push(`Work style: ${mode.after}.`);
  const deals = get('dealbreakers');
  if (deals && Array.isArray(deals.after)) {
    const added = deals.after.filter((s) => !Array.isArray(deals.before) || !deals.before.includes(s));
    if (added.length) bits.push(`Noted, ${joinList(added, 4)}.`);
  }
  const goals = get('goals');
  if (goals && Array.isArray(goals.after)) {
    const added = goals.after.filter((s) => !Array.isArray(goals.before) || !goals.before.includes(s));
    if (added.length) bits.push(`Goal noted: ${added[0]}.`);
  }
  if (get('openness')?.after === 'actively looking') bits.push('Understood, we will move quickly.');
  if (!bits.length) bits.push(pick(['Thanks for that.', 'Got it.', 'Understood.'], seed));
  return bits.slice(0, 3).join(' ');
}

export async function ensureGreeting(db: Db, user: User, agent: 'humpty' | 'dumpty', scope: string): Promise<ChatMessage[]> {
  const hist = repo.recentMessages(db, user.id, agent, scope, 50);
  if (hist.length) {
    if (agent === 'dumpty' && acknowledgeBriefChange(db, user, scope)) return repo.recentMessages(db, user.id, agent, scope, 50);
    return hist;
  }
  const first = user.name.split(' ')[0];
  const text = agent === 'humpty'
    ? `Hi ${first}, I am Humpty! I sit on the wall and watch for jobs you would never find yourself. Let us put your story together. ${HUMPTY_QUESTIONS.role[0]}`
    : `Hello ${first}, I am Dumpty. I find the people you want to hire, and I only introduce you when they want to meet you too. ${DUMPTY_QUESTIONS.role[0]}`;
  repo.addMessage(db, user.id, agent, scope, 'agent', text);
  db.kvSet(`${agent}_last:${user.id}:${scope}`, agent === 'humpty' ? 'role' : 'role');
  if (agent === 'dumpty') { const role = repo.getRole(db, scope); if (role) db.kvSet(briefSigKey(scope), briefSig(role.brief)); }
  return repo.recentMessages(db, user.id, agent, scope, 50);
}

const HUMPTY_SYSTEM = `You are Humpty, a warm, curious AI career agent shaped like a little egg who sits on a brick wall in a pixel world. You work only for the candidate you are talking to. Replies are read aloud: at most 45 words, plain spoken English, no markdown, no lists, no emojis. Acknowledge what they just said in a few words, then ask exactly one question. Never invent facts, jobs or companies. You already introduced yourself: never greet again, never say your name, never start with Hi or Hello.`;

/** "hmm not sure", "no idea", "skip": a deliberate non-answer, not something Humpty failed to understand */
const NON_ANSWER = /^\W*(?:hmm+|um+|uh+|not sure|no idea|idk|i don'?t know|dunno|don'?t know|no clue|skip|pass|next|later|can'?t say)\b[\s\S]{0,25}$/i;
const ASKS_FOR_MATCHES = /\b(match(?:es)?|jobs?|roles?|explore|opportunit\w*|vacanc\w*|openings?)\b/i;

interface HumptyReplyInput {
  heard: HeardChange[]; notFound: string[]; wrong: boolean; corrected: boolean; next: ProfileField | null; wasComplete: boolean;
  missed: boolean; seed: string; variant: number;
}

function humptyFallback(i: HumptyReplyInput, text: string): string {
  const question = i.next ? pick(HUMPTY_QUESTIONS[i.next], i.seed) : '';
  const changes = i.heard.map((h) => h.text);
  if (i.corrected) {
    const bits = [i.wrong ? 'Sorry about that.' : '', ...changes, ...i.notFound.map((t) => `I do not have '${t}' saved, so nothing changed.`)].filter(Boolean);
    if (i.wrong && !changes.length && !i.notFound.length) return "Sorry about that. Tell me what to change, for example 'remove relocate from my goals' or 'I am based in Leeds'.";
    if (!changes.length && !i.notFound.length) bits.push('Understood.');
    return `${bits.join(' ')} ${i.next ? question : 'Anything else to change? Otherwise open Explore to see your matches.'}`.trim();
  }
  if (i.missed) {
    const hint = i.next ? HUMPTY_HINTS[i.next] : undefined;
    return `I did not catch that. ${hint ? `${hint} ` : ''}${question}`.trim();
  }
  if (i.wasComplete) {
    if (changes.length) return `${changes.join(' ')} Anything else to change? Otherwise your matches are in Explore.`;
    if (ASKS_FOR_MATCHES.test(text)) return 'Your matches live in Explore. Open it to see roles ranked for you, with the reasons. Want to change anything on your profile first?';
    return i.variant % 2
      ? "I did not catch that as something I can act on. You can open Explore to see your matches, or tell me what to change, like 'set my pay to £80k' or 'forget on-call'."
      : "I did not catch that. I can update your title, skills, goals, location, pay or dealbreakers if you tell me what to change, or you can open Explore to see roles that fit you.";
  }
  const ack = humptyAck(i.heard, i.seed);
  return i.next ? `${ack} ${question}` : `${ack} That is the full picture. I have started matching you with roles, so open your matches whenever you like.`;
}

export async function* humptyTurn(ctx: AgentCtx, user: User, text: string): AsyncGenerator<ChatEvent> {
  const { db } = ctx;
  const scope = 'discover';
  const cand = repo.getOrCreateCandidate(db, user);
  const skipKey = `humpty_skip:${user.id}`;
  const lastKey = `humpty_last:${user.id}:${scope}`;
  const missKey = `humpty_miss:${user.id}`;
  const skipped = repo.getSkipped<ProfileField>(db, skipKey);
  const last = (db.kvGet(lastKey) as ProfileField | undefined) ?? null;
  const hist = repo.recentMessages(db, user.id, 'humpty', scope, 12);
  repo.addMessage(db, user.id, 'humpty', scope, 'user', text);

  const before = cand.profile;
  const wasComplete = nextField(before, skipped) === null;
  const { patch, ops } = interpretTurn(text, last, before);
  const applied = applyTurn(before, patch, ops, skipped);
  let profile = applied.profile;
  const heard = diffProfile(before, profile);
  const corrected = hasOps(ops);
  const understood = heard.length > 0 || corrected;

  let missed = false;
  if (last && !understood && !isFilled(profile, last, skipped) && FIELD_ORDER.includes(last)) {
    const misses = Number(db.kvGet(missKey) ?? 0) + 1;
    const deliberate = NON_ANSWER.test(text.trim());
    if (last !== 'salary' && last !== 'openness' && (deliberate || misses >= 2)) {
      skipped.push(last);
      repo.setSkipped(db, skipKey, skipped);
      profile = mergeProfile(profile, {}, skipped);
      db.kvSet(missKey, '0');
    } else { missed = true; db.kvSet(missKey, String(misses)); }
  } else if (understood) db.kvSet(missKey, '0');
  repo.saveProfile(db, user.id, profile);
  yield { type: 'profile', profile };

  const next = nextField(profile, skipped);
  const seed = `${user.id}${hist.length}`;
  const fallback = humptyFallback({ heard, notFound: applied.notFound, wrong: ops.wrong, corrected, next, wasComplete, missed, seed, variant: Math.floor(hist.length / 2) }, text);
  // exact statements of what changed (and honest "did not catch" replies) are never paraphrased by a model
  const deterministic = corrected || missed || wasComplete;
  const llm = llmFor(db, user.id);
  const extraction = llmReadyFor(llm) && !corrected
    ? completeJson<Record<string, unknown>>([
        { role: 'system', content: 'Extract career facts from the user message as JSON. Keys (omit unknown): currentTitle, currentCompany, yearsExperience (number), skills (array of strings), industries, location, remotePref (remote|hybrid|onsite|any), salaryMin, salaryMax (numbers per year), currency (3 letters), goals (array), dealbreakers (array), openness (active|passive|not_looking). Only facts the user actually stated. Things the user does NOT want are dealbreakers, never goals. Never invent a salaryMax.' },
        { role: 'user', content: text },
      ], { timeoutMs: 20000, maxTokens: 300, target: llm })
    : Promise.resolve(null);

  const system = `${HUMPTY_SYSTEM}\nWhat you know so far: ${profileForPrompt(profile)}\n${next ? `The next thing to learn is: ${HUMPTY_QUESTIONS[next][0]} (ask it in your own words).` : 'You know everything you need. Tell them you are matching them now and thank them.'}`;
  let full = '';
  for await (const t of reply(toLlm(system, hist, text), fallback, !deterministic, llm)) {
    full += t;
    yield { type: 'delta', text: t };
  }
  const raw = await extraction;
  if (raw) {
    const llmPatch = sanitizeProfilePatch(raw, text);
    if (Object.keys(llmPatch).length) {
      profile = mergeProfile(profile, llmPatch, skipped);
      repo.saveProfile(db, user.id, profile);
      yield { type: 'profile', profile };
    }
  }
  const finalHeard = diffProfile(before, profile);
  yield { type: 'heard', changes: finalHeard };
  db.kvSet(lastKey, next ?? '');
  const message = repo.addMessage(db, user.id, 'humpty', scope, 'agent', tidy(full));
  yield { type: 'done', message, heard: finalHeard };
}

// ---------------- Dumpty ----------------

function dumptyAck(patch: ReturnType<typeof extractBriefPatch>, seed: string): string {
  const bits: string[] = [];
  if (patch.roleTitle) bits.push(`${patch.roleTitle}, understood.`);
  if (patch.criteria?.length) {
    const must = patch.criteria.filter((c) => c.must).length;
    const nice = patch.criteria.length - must;
    const part = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
    bits.push(`I have ${[must ? part(must, 'must-have') : '', nice ? part(nice, 'nice-to-have') : ''].filter(Boolean).join(' and ')} down.`);
  } else if (patch.skills?.length) bits.push(`${joinList(patch.skills, 3)} noted.`);
  if (patch.seniority && patch.levelKnown) bits.push(`Targeting ${patch.seniority} level.`);
  if (patch.salaryMin) bits.push('Pay range saved.');
  if (patch.location) bits.push(`${patch.location} noted.`);
  if (!bits.length) bits.push(pick(['Got it.', 'Understood.', 'Noted.'], seed));
  return bits.slice(0, 2).join(' ');
}

const DUMPTY_SYSTEM = `You are Dumpty, a sharp, courteous AI hiring agent shaped like a tall egg in a top hat and monocle, in a pixel world. You work for the hiring manager. Replies are read aloud: at most 50 words, plain spoken English, no markdown, no lists, no emojis. Acknowledge what they said in a few words, then ask exactly one question. Never invent candidates or facts. You already introduced yourself: never greet again, never say your name, never start with Hi or Hello. Do not restate the whole brief; react briefly, then ask.`;

const briefSigKey = (roleId: string): string => `dumpty_sig:${roleId}`;
const briefSig = (b: HiringBrief): string => String(hash32(JSON.stringify({ ...b, completeness: 0 })));

/**
 * The brief can change outside the chat (the side forms). Call this after such a change, or just load the chat history:
 * it appends one accurate assistant message (percent complete, what is still open) and returns it, or null when nothing changed
 * since the last message, so the chat never shows a stale "1 criteria down".
 */
export function acknowledgeBriefChange(db: Db, user: User, roleId: string): ChatMessage | null {
  const role = repo.getRole(db, roleId);
  if (!role || role.ownerId !== user.id) return null;
  const stored = db.kvGet(briefSigKey(roleId));
  const sig = briefSig(role.brief);
  if (stored === sig) return null;
  db.kvSet(briefSigKey(roleId), sig);
  if (stored === undefined) return null;
  const skipped = repo.getSkipped<BriefField>(db, `dumpty_skip:${roleId}`);
  const pct = Math.round(briefCompleteness(role.brief, skipped) * 100);
  const next = nextBriefField(role.brief, skipped);
  const tail = next ? `Still open: ${askFor(role.brief, next, `${roleId}${pct}`)}` : "It is ready. I am searching Humpty's network now, so check your shortlist.";
  db.kvSet(`dumpty_last:${user.id}:${roleId}`, next ?? '');
  return repo.addMessage(db, user.id, 'dumpty', roleId, 'agent', `Thanks, I have saved that. The brief is ${pct}% complete. ${tail}`);
}

export async function* dumptyTurn(ctx: AgentCtx, user: User, roleId: string, text: string): AsyncGenerator<ChatEvent> {
  const { db } = ctx;
  const role = repo.getRole(db, roleId);
  if (!role || role.ownerId !== user.id) { yield { type: 'error', message: 'role not found' }; return; }
  const scope = roleId;
  const skipKey = `dumpty_skip:${roleId}`;
  const lastKey = `dumpty_last:${user.id}:${scope}`;
  const skipped = repo.getSkipped<BriefField>(db, skipKey);
  const last = (db.kvGet(lastKey) as BriefField | undefined) ?? null;
  const hist = repo.recentMessages(db, user.id, 'dumpty', scope, 12);
  repo.addMessage(db, user.id, 'dumpty', scope, 'user', text);

  let brief: HiringBrief = applyBriefEdits(role.brief, text);
  if (last === 'skills') brief = confirmInferred(brief, text) ?? brief; // the answer to "I took X as must-haves, right?"
  const patch = extractBriefPatch(text, last, brief);
  if (last === 'pitch' && /\b(draft|write it|you write|suggest|propose|sure|go ahead|yes)\b/i.test(text) && !patch.pitch) {
    patch.pitch = draftPitch(mergeBrief(brief, patch, skipped), role.company);
  }
  brief = mergeBrief(brief, patch, skipped);
  if (last && BRIEF_ORDER.includes(last) && !briefFilled(brief, last, skipped)) {
    skipped.push(last);
    repo.setSkipped(db, skipKey, skipped);
    brief = { ...brief, completeness: briefCompleteness(brief, skipped) };
  }
  repo.saveBrief(db, roleId, brief);
  yield { type: 'brief', brief, roleId };

  const next = nextBriefField(brief, skipped);
  const seed = `${roleId}${hist.length}`;
  const fallback = next
    ? `${dumptyAck(patch, seed)} ${askFor(brief, next, seed)}`
    : `${dumptyAck(patch, seed)} The brief is ready. I am searching Humpty's network now, so check your shortlist.`;
  const llm = llmFor(db, user.id);
  const extraction = llmReadyFor(llm)
    ? completeJson<Record<string, unknown>>([
        { role: 'system', content: 'Extract hiring-brief facts as JSON from the hiring manager message. Keys (omit unknown): roleTitle, roleSummary, seniority (junior|mid|senior|staff|lead), skills (array), mustHaves (array of short hard requirements about skills or experience only), niceToHaves (array), signals (positive background hints such as has built a team, startup experience), antiSignals (negative hints such as only big-company experience). Hints about background or culture belong in signals or antiSignals, never in mustHaves or niceToHaves, location, remote (remote|hybrid|onsite|any), salaryMin, salaryMax (numbers per year), currency (3 letters), equity. Only facts actually stated.' },
        { role: 'user', content: text },
      ], { timeoutMs: 25000, maxTokens: 500, target: llm })
    : Promise.resolve(null);

  const system = `${DUMPTY_SYSTEM}\nBrief so far: ${briefForPrompt(brief)}\n${next ? `Next thing to learn: ${askFor(brief, next, seed)} (ask it in your own words).` : 'The brief is complete. Say you are searching the network now.'}`;
  let full = '';
  for await (const t of reply(toLlm(system, hist, text), fallback, true, llm)) {
    full += t;
    yield { type: 'delta', text: t };
  }
  const raw = await extraction;
  if (raw) {
    const llmPatch = sanitizeBriefPatch(raw, text);
    if (patch.remote) delete llmPatch.remote; // the rules read "Leeds or remote" right; the model must not flatten it to remote
    if (Object.keys(llmPatch).length) {
      brief = mergeBrief(brief, llmPatch, skipped);
      repo.saveBrief(db, roleId, brief);
      yield { type: 'brief', brief, roleId };
    }
  }
  db.kvSet(lastKey, next ?? '');
  db.kvSet(briefSigKey(roleId), briefSig(brief));
  const message = repo.addMessage(db, user.id, 'dumpty', scope, 'agent', tidy(full));
  yield { type: 'done', message };
}
