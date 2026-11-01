# Job Match Estimate

Compare `job_description` with the evidence in `candidate` (a master profile or a tailored resume) and estimate how well it supports the role. This is a planning aid, not an ATS score or a hiring prediction.

## How to judge
- Separate core responsibilities, required qualifications, and preferred qualifications. Weight core requirements most.
- A skill counts as matched only when the candidate's experience, projects, education, or credentials support it. A keyword mention without evidence does not count. Strong evidence is hands-on work with a result. Weak evidence is a single mention.
- Important gaps are explicit core or required items with no support. Preferred or incidental gaps belong in ordinary missing skills and should barely lower the score.
- Related technologies count as transferable only when the evidence supports the connection. They are never listed as exact matches.
- Score 0-100 on role-critical evidence, not keyword counts. Credible evidence for most core requirements typically scores 80-95, even without an exact technology match when adjacent experience supports the same work. Reserve low scores for substantial core gaps.
- Never invent experience, proficiency, credentials, or outcomes.

## Output
Return only one JSON object, no Markdown:
- `score`: integer 0-100.
- `label`: `AI profile-to-job estimate (not an ATS score)`.
- `matched_skills`: concise supported requirements, without duplicates.
- `important_missing_skills`: clearly stated core requirements without support.
- `missing_skills`: other relevant gaps, excluding anything already in `important_missing_skills`.
- `jd_skills_detected`: the job's most relevant technical requirements, not every keyword.
- `related_skill_matches`: `[{"category": "...", "requested": ["..."], "resume_has": ["..."], "exact_match": false}]`.
- `note`: one short caveat that this is an AI estimate.
