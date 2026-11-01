import re
from schemas import Resume

# Editable skill vocabulary for a transparent, reproducible baseline score.
SKILLS = [
 'python','java','javascript','typescript','react','next.js','vue.js','node.js','fastapi','django','flask',
 'sql','postgresql','mysql','mongodb','redis','aws','azure','gcp','docker','kubernetes',
 'terraform','git','github actions','ci/cd','rest','graphql','grpc','microservices',
 'machine learning','llm','rag','pytorch','tensorflow','pandas','spark','kafka',
 'linux','unit testing','system design','agile','html','css','go','c++','c#',
 'mcp','adk','oauth2','jwt','langchain','langgraph','github actions','azure devops','bash',
 'websockets','sqlalchemy','vector search','terraform','rbac','aws bedrock','grafana','mlops'
]

RELATED_SKILLS = {
    'backend framework': {'fastapi', 'flask', 'django'},
    'frontend framework': {'react', 'next.js', 'vue.js'},
    'cloud provider': {'aws', 'gcp', 'azure'},
    'relational database': {'postgresql', 'mysql'},
}
MANDATORY_LANGUAGE = re.compile(
    r'\b(required|must(?:[- ]have)?|minimum qualifications?|need to have|'
    r'requirement|strong experience with|proficiency in)\b',
    re.IGNORECASE,
)

def contains(text: str, skill: str) -> bool:
    return bool(re.search(r'(?<!\w)' + re.escape(skill) + r'(?!\w)', text, flags=re.I))

def explicitly_required(jd: str, skill: str) -> bool:
    for match in re.finditer(r'(?<!\w)' + re.escape(skill) + r'(?!\w)', jd, flags=re.I):
        sentence_start = max(
            jd.rfind(mark, 0, match.start()) for mark in ('.', '!', '?', '\n')
        ) + 1
        sentence_ends = [jd.find(mark, match.end()) for mark in ('.', '!', '?', '\n')]
        sentence_ends = [end for end in sentence_ends if end >= 0]
        sentence_end = min(sentence_ends) if sentence_ends else len(jd)
        context = jd[sentence_start:sentence_end]
        if MANDATORY_LANGUAGE.search(context):
            return True
    return False

def analyze(jd: str, resume: Resume) -> dict:
    content = resume.model_dump_json(exclude={'contact', 'company', 'role'})
    required = [s for s in SKILLS if contains(jd, s)]
    matched = [s for s in required if contains(content, s)]
    missing = [s for s in required if s not in matched]
    score = round(100 * len(matched) / len(required)) if required else None
    important_missing = [skill for skill in missing if explicitly_required(jd, skill)]
    related_matches = []
    for category, family in RELATED_SKILLS.items():
        requested = [skill for skill in SKILLS if skill in family and skill in required]
        available = [skill for skill in SKILLS if skill in family and contains(content, skill)]
        if requested and available:
            related_matches.append({
                'category': category,
                'requested': requested,
                'resume_has': available,
                'exact_match': bool(set(requested) & set(available)),
            })
    return {
        'score': score,
        'label': 'Skill keyword coverage (not a real ATS score)',
        'matched_skills': matched, 'missing_skills': missing,
        'jd_skills_detected': required,
        'important_missing_skills': important_missing,
        'related_skill_matches': related_matches,
        'note': 'Keyword coverage is heuristic. Important missing terms are those near explicit requirement language; related technologies are shown separately and are not counted as exact matches.'
    }
