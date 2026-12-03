import type { CandidateProfile, ChatEvent, ChatMessage, HiringBrief, User } from '../../../shared/types.ts';
import type { Db } from '../db.ts';
import { completeJson, llmReady, streamChat } from '../llm.ts';
import type { LlmMessage } from '../llm.ts';
import * as repo from '../repo.ts';
import { hash32, joinList } from '../text.ts';
import {
  BRIEF_ORDER, briefCompleteness, briefFilled, briefForPrompt, draftPitch, extractBriefPatch, mergeBrief, nextBriefField,
} from './brief.ts';
import type { BriefField } from './brief.ts';
import { applyBriefEdits } from './edits.ts';
import {
  FIELD_ORDER, extractProfilePatch, isFilled, mergeProfile, nextField, profileForPrompt,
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

const DUMPTY_QUESTIONS: Record<BriefField, string[]> = {
  role: ['Tell me about the role: what will this person own, and why does it exist? Pasting a job description works too.', 'Who do you need? Describe the role or paste the job description.'],
  skills: ['What are the must-haves? Name the three things this person absolutely needs to have done.', 'Which skills or experiences are non-negotiable, and which are just nice to have?'],
  level: ['How senior should they be, or how many years of experience?', 'What level are you hiring at: junior, mid, senior, staff or lead?'],
  where: ['Where will they work: remote, hybrid, or a specific city?', 'Location and working style: remote, hybrid or on-site?'],
  comp: ['What is the pay range? Mention equity too, if there is any.', 'What can you offer: salary range and equity?'],
  signals: ['Any signals that tell you someone is great, or red flags to avoid? Reference profiles help too.', 'What does a great hire look like, and what would make you pass?'],
  pitch: ['Last thing: how would you sell this role to a candidate in two sentences? Say "draft it" and I will write one.', 'How should I pitch this role to candidates? Or say "draft it" and I will propose one.'],
};

const pick = (arr: string[], seed: string): string => arr[hash32(seed) % arr.length];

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

/** Stream an LLM reply, falling back to `fallback` when the model is down or errors before the first token. */
async function* reply(messages: LlmMessage[], fallback: string): AsyncGenerator<string> {
  if (llmReady()) {
    let got = false;
    let buf = '';
    try {
      for await (const t of streamChat(messages, { temperature: 0.7, maxTokens: 160 })) {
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

function humptyAck(patch: ReturnType<typeof extractProfilePatch>, p: CandidateProfile, seed: string): string {
  const bits: string[] = [];
  if (patch.currentTitle) bits.push(pick([`A ${patch.currentTitle}, lovely.`, `${patch.currentTitle}, got it.`], seed));
  if (patch.yearsExperience) bits.push(`${patch.yearsExperience} years, noted.`);
  if (patch.skills?.length) bits.push(`${joinList(patch.skills, 3)}: strong toolbox.`);
  if (patch.salaryMin) bits.push('Pay noted.');
  if (patch.location) bits.push(`${patch.location}, got it.`);
  if (patch.openness === 'active') bits.push('Understood, we will move quickly.');
  if (!bits.length) bits.push(pick(['Thanks for that.', 'Got it.', 'Understood.'], seed));
  void p;
  return bits.slice(0, 2).join(' ');
}

export async function ensureGreeting(db: Db, user: User, agent: 'humpty' | 'dumpty', scope: string): Promise<ChatMessage[]> {
  const hist = repo.recentMessages(db, user.id, agent, scope, 50);
  if (hist.length) return hist;
  const first = user.name.split(' ')[0];
  const text = agent === 'humpty'
    ? `Hi ${first}, I am Humpty! I sit on the wall and watch for jobs you would never find yourself. Let us put your story together. ${HUMPTY_QUESTIONS.role[0]}`
    : `Hello ${first}, I am Dumpty. I find the people you want to hire, and I only introduce you when they want to meet you too. ${DUMPTY_QUESTIONS.role[0]}`;
  repo.addMessage(db, user.id, agent, scope, 'agent', text);
  db.kvSet(`${agent}_last:${user.id}:${scope}`, agent === 'humpty' ? 'role' : 'role');
  return repo.recentMessages(db, user.id, agent, scope, 50);
}

const HUMPTY_SYSTEM = `You are Humpty, a warm, curious AI career agent shaped like a little egg who sits on a brick wall in a pixel world. You work only for the candidate you are talking to. Replies are read aloud: at most 45 words, plain spoken English, no markdown, no lists, no emojis. Acknowledge what they just said in a few words, then ask exactly one question. Never invent facts, jobs or companies. You already introduced yourself: never greet again, never say your name, never start with Hi or Hello.`;

export async function* humptyTurn(ctx: AgentCtx, user: User, text: string): AsyncGenerator<ChatEvent> {
  const { db } = ctx;
  const scope = 'discover';
  const cand = repo.getOrCreateCandidate(db, user);
  const skipKey = `humpty_skip:${user.id}`;
  const lastKey = `humpty_last:${user.id}:${scope}`;
  const skipped = repo.getSkipped<ProfileField>(db, skipKey);
  const last = (db.kvGet(lastKey) as ProfileField | undefined) ?? null;
  const hist = repo.recentMessages(db, user.id, 'humpty', scope, 12);
  repo.addMessage(db, user.id, 'humpty', scope, 'user', text);

  const patch = extractProfilePatch(text, last, cand.profile);
  let profile = mergeProfile(cand.profile, patch, skipped);
  if (last && !isFilled(profile, last, skipped) && FIELD_ORDER.includes(last)) {
    skipped.push(last);
    repo.setSkipped(db, skipKey, skipped);
    profile = mergeProfile(profile, {}, skipped);
  }
  repo.saveProfile(db, user.id, profile);
  yield { type: 'profile', profile };

  const next = nextField(profile, skipped);
  const seed = `${user.id}${hist.length}`;
  const fallback = next
    ? `${humptyAck(patch, profile, seed)} ${pick(HUMPTY_QUESTIONS[next], seed)}`
    : `${humptyAck(patch, profile, seed)} That is the full picture. I have started matching you with roles, so open your matches whenever you like.`;
  const extraction = llmReady()
    ? completeJson<Record<string, unknown>>([
        { role: 'system', content: 'Extract career facts from the user message as JSON. Keys (omit unknown): currentTitle, currentCompany, yearsExperience (number), skills (array of strings), industries, location, remotePref (remote|hybrid|onsite|any), salaryMin, salaryMax (numbers per year), currency (3 letters), goals (array), dealbreakers (array), openness (active|passive|not_looking). Only facts the user actually stated.' },
        { role: 'user', content: text },
      ], { timeoutMs: 20000, maxTokens: 300 })
    : Promise.resolve(null);

  const system = `${HUMPTY_SYSTEM}\nWhat you know so far: ${profileForPrompt(profile)}\n${next ? `The next thing to learn is: ${HUMPTY_QUESTIONS[next][0]} (ask it in your own words).` : 'You know everything you need. Tell them you are matching them now and thank them.'}`;
  let full = '';
  for await (const t of reply(toLlm(system, hist, text), fallback)) {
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
  db.kvSet(lastKey, next ?? '');
  const message = repo.addMessage(db, user.id, 'humpty', scope, 'agent', tidy(full));
  yield { type: 'done', message };
}

// ---------------- Dumpty ----------------

function dumptyAck(patch: ReturnType<typeof extractBriefPatch>, seed: string): string {
  const bits: string[] = [];
  if (patch.roleTitle) bits.push(`${patch.roleTitle}, understood.`);
  if (patch.criteria?.length) bits.push(`I have ${patch.criteria.length} criteria down.`);
  else if (patch.skills?.length) bits.push(`${joinList(patch.skills, 3)} noted.`);
  if (patch.seniority && patch.levelKnown) bits.push(`Targeting ${patch.seniority} level.`);
  if (patch.salaryMin) bits.push('Pay range saved.');
  if (patch.location) bits.push(`${patch.location} noted.`);
  if (!bits.length) bits.push(pick(['Got it.', 'Understood.', 'Noted.'], seed));
  return bits.slice(0, 2).join(' ');
}

const DUMPTY_SYSTEM = `You are Dumpty, a sharp, courteous AI hiring agent shaped like a tall egg in a top hat and monocle, in a pixel world. You work for the hiring manager. Replies are read aloud: at most 50 words, plain spoken English, no markdown, no lists, no emojis. Acknowledge what they said in a few words, then ask exactly one question. Never invent candidates or facts. You already introduced yourself: never greet again, never say your name, never start with Hi or Hello. Do not restate the whole brief; react briefly, then ask.`;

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
    ? `${dumptyAck(patch, seed)} ${pick(DUMPTY_QUESTIONS[next], seed)}`
    : `${dumptyAck(patch, seed)} The brief is ready. I am searching Humpty's network now, so check your shortlist.`;
  const extraction = llmReady()
    ? completeJson<Record<string, unknown>>([
        { role: 'system', content: 'Extract hiring-brief facts as JSON from the hiring manager message. Keys (omit unknown): roleTitle, roleSummary, seniority (junior|mid|senior|staff|lead), skills (array), mustHaves (array of short hard requirements about skills or experience only), niceToHaves (array), signals (positive background hints such as has built a team, startup experience), antiSignals (negative hints such as only big-company experience). Hints about background or culture belong in signals or antiSignals, never in mustHaves or niceToHaves, location, remote (remote|hybrid|onsite|any), salaryMin, salaryMax (numbers per year), currency (3 letters), equity. Only facts actually stated.' },
        { role: 'user', content: text },
      ], { timeoutMs: 25000, maxTokens: 500 })
    : Promise.resolve(null);

  const system = `${DUMPTY_SYSTEM}\nBrief so far: ${briefForPrompt(brief)}\n${next ? `Next thing to learn: ${DUMPTY_QUESTIONS[next][0]} (ask it in your own words).` : 'The brief is complete. Say you are searching the network now.'}`;
  let full = '';
  for await (const t of reply(toLlm(system, hist, text), fallback)) {
    full += t;
    yield { type: 'delta', text: t };
  }
  const raw = await extraction;
  if (raw) {
    const llmPatch = sanitizeBriefPatch(raw, text);
    if (Object.keys(llmPatch).length) {
      brief = mergeBrief(brief, llmPatch, skipped);
      repo.saveBrief(db, roleId, brief);
      yield { type: 'brief', brief, roleId };
    }
  }
  db.kvSet(lastKey, next ?? '');
  const message = repo.addMessage(db, user.id, 'dumpty', scope, 'agent', tidy(full));
  yield { type: 'done', message };
}
