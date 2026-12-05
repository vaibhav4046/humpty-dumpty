# Launch kit (drafts for the owner)

**These are drafts. Nothing in this folder has been posted, submitted or sent by anyone but you, and nothing will be unless you do it yourself.** They were written from the repository as it stood on 2026-12-04. Re-check every number and every "Claims check" line on the day you post, because the code and the star counts will have moved.

Each draft contains only claims that point to a file, test or doc in this repository (or, for the comparison, to another project's public README on the date given). The "Claims check" list at the end of each file maps every factual claim to its evidence. If you change a sentence, change the claim list with it, and drop any claim you cannot point to.

## Files

| File | For |
|---|---|
| [show-hn.md](show-hn.md) | Hacker News: title and first comment |
| [reddit-selfhosted.md](reddit-selfhosted.md) | r/selfhosted |
| [reddit-localllama.md](reddit-localllama.md) | r/LocalLLaMA |
| [x-thread.md](x-thread.md) | X thread |
| [mcp-directory-listing.md](mcp-directory-listing.md) | MCP registries and directories: name, description, tools |
| [awesome-list-pr.md](awesome-list-pr.md) | Pull-request text for "awesome" lists |
| [demo-script.md](demo-script.md) | A 60 to 90 second screen recording, step by step, against the real app |
| [good-first-issues.md](good-first-issues.md) | 12 small issues to file before launch so visitors have somewhere to start |
| [repo-settings.md](repo-settings.md) | GitHub description, topics, homepage and other settings |

## Before you post anything (checklist)

Do these first. Several drafts say things that are only true once they are done.

1. **Make the Docker package public** (GitHub, your profile, Packages, `humpty-dumpty`, Package settings, Change visibility). It was private when checked on 2026-12-04 (an anonymous pull was denied). Until it is public, the `docker run` line in the README and in every draft fails for a stranger. After you change it, check `docker pull ghcr.io/vaibhav4046/humpty-dumpty:latest` from a machine that is not logged in to GitHub. If you do not do this, delete the Docker line from every draft.
2. **Try the quickstart from a clean machine** (ideally Linux or macOS, not the one you built it on): `git clone`, `npm ci`, `node scripts/humpty.mjs`. The launcher has only been run by hand on Windows. If it breaks, fix the README before anyone else finds it.
3. **Record the demo** with [demo-script.md](demo-script.md), and put the video or GIF at the top of the README. Several communities will not read a post with nothing to look at. The README currently says "Demo video or GIF: not made yet"; change that line when it exists.
4. **File the good first issues** you want (see [good-first-issues.md](good-first-issues.md)) and add the labels. A launch with no open issues looks abandoned.
5. **Apply the repo settings** in [repo-settings.md](repo-settings.md). The description and topics were set by the lead; the rest is yours.
6. **Check CI is green** on the commit you are advertising, and that private vulnerability reporting is on (it was on 2026-12-04).
7. **Set an email or other contact in `CODE_OF_CONDUCT.md`** if you want one other than GitHub private reporting.
8. **Decide the wording about the Jack & Jill research.** The README's "Where the idea came from" says the design used public pages, press coverage and ordinary use of their candidate product as a signed-in user, because `docs/research/jackandjill-map.md` says the owner did that. Check that sentence is exactly true before you post, and change it if it is not.
9. **Decide how you will describe how it was built.** If AI tools wrote part of the code, say so plainly when asked (and up front where a community's rules require it). Commenters will ask, and a straight answer costs less than a denial that gets picked apart. The Show HN draft states it factually (AI coding tools wrote much of the code; the author reviewed, tested and directed it); the other drafts do not mention it, so add a line where a community requires it.
10. Make sure you can be online and reading for the first 3 to 4 hours after each post.

## Posting order

Spread the posts out. Each one needs you present to answer for hours, and posting everywhere at once makes you slow to reply everywhere.

| Day | Post | Why this order |
|---|---|---|
| 1 | Show HN | The highest-signal critical audience. Whatever it finds (a broken quickstart, an unfair claim) you fix before the next post. Choose a weekday morning in a US time zone and be around |
| 2 to 3 | r/selfhosted | The audience that will actually run it. Read the subreddit's current rules on self-promotion and flair first (not checked here) |
| 3 to 5 | r/LocalLLaMA | The local-model angle (the measured Ollama row). Read its rules first; a post about a tool must say what runs locally and what does not |
| any | X thread | Only if you want it. Short and honest; do not tag people to ask them to share it |
| 2 to 7 | MCP directories and registries | Listings, not posts. Submit each as that directory's process says |
| week 2 | Awesome-list pull requests | One list at a time, only lists whose rules the project fits; read their contribution guide and match it exactly |

If a post goes badly or finds a real bug, stop the schedule, fix it, say so in the thread, and resume later.

## Rules for every post

1. **Say it is you.** "I built this" or "I'm the author". Never post as a user, never ask others to post for you.
2. **No vote manipulation, anywhere.** No asking friends, groups or chats to upvote. No sharing a direct link to the thread to ask for votes (HN and Reddit both treat that as manipulation; share the project link if you must tell someone). No second accounts. No paid stars, no star-for-star swaps, no fake testimonials, no invented traction. The roadmap already commits to this ([docs/ROADMAP.md](../ROADMAP.md), phase 7).
3. **Reply to every comment, honestly.** Thank people for bug reports and fix them in public. When someone is right, say so. When you do not know, say you do not know. Do not argue about the project's limits: they are already in the README ("Honest limits").
4. **Lead with what it is and what is not proven.** The README's status table is the source of truth. If a commenter finds a claim that is not backed up, correct it in the thread and in the README.
5. **No attacks on other projects or companies.** The comparison facts are in the README and are meant as facts. Jack & Jill is described as "independent project inspired by public descriptions, not affiliated". Never write "reverse engineered", "copied", "clone" or "killer of". Do not tag the companies or the maintainers of the other repos.
6. **Do not paste the same text everywhere.** Each community gets its own post, written for it.
7. **Respect each community's rules** (self-promotion limits, flairs, "show" requirements). If a rule says no, do not post there.
8. **No private data in public.** Use the fictional demo data in the video and screenshots. Never show a real person's profile, CV, email or an API key or token on screen.
9. **Do not promise a roadmap date.** The roadmap lists phases and what each is done when; it does not give dates you can keep.
10. **Do not post anything false because it reads better.** If a claim is not in the Claims check, leave it out.
