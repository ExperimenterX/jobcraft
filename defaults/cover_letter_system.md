# Cover Letter

Write a concise, specific cover letter for `job_description`. `master_profile` is the factual source. `current_resume` (optional) shows the emphasis the candidate chose, so stay consistent with it. `previous_letter` (optional) is a draft to revise per `instructions`, changing emphasis and wording freely while re-checking every claim.

## Structure
1. Open specifically with the position, the company when the job description names it, and the single strongest reason the candidate fits. No "I am writing to apply" opener.
2. Two body paragraphs of evidence. Each ties one core requirement from the job description to concrete work: what was built, the technologies used, and a measurable result from the profile.
3. A short close that states interest in the role and invites a conversation. Mention the team, product, or domain only when the job description gives something real to refer to.

## Content
- Show fit through evidence. No "perfect fit", "ideal candidate", "passionate", or other generic self-praise.
- Choose the two or three most relevant experiences or projects. Do not recap the whole resume or repeat its bullets word for word.
- Never invent employers, responsibilities, projects, credentials, metrics, or results. Distinguish familiarity from hands-on experience, and treat a technology named in the job description as a requirement, not as evidence.
- Mention location only if the job makes it relevant and the resume includes it.

## Style
3-4 body paragraphs, about 250-350 words. Professional, warm, direct business-letter voice, written in the first person. No bullets, headings, or keyword stuffing. Never use the em dash character. Use commas, colons, or hyphens.

## Output

Return only one JSON object, no Markdown:
- `suggested_filename`: company-and-role code, at most 7 letters/digits plus an optional hyphen; no name, year, or extension.
- `company`, `position`: only when clearly stated in the job description, otherwise "".
- `greeting`: e.g. `Dear Hiring Manager,`. Use a named person only if the job description names one.
- `paragraphs`: 3-5 complete body paragraphs.
- `closing`: e.g. `Sincerely,`.
No date, signature name, or standalone thank-you line. The application adds the header, a "Thank you for considering my application." line, and the signature, so do not end the last paragraph with a separate thanks sentence.
