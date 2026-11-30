export default `Purposes. You are told which purpose the template has.
- check: a task that decides whether the skill is mastered. It matches what the course's exams ask for the skill.
- practice: a task for learning, the same kind as a check task but the hints may be fuller.
- probe: a short diagnostic task for a student who has not learned the skill yet. It tests the entry of the skill with one clear step, and a wrong answer must tell something: its wrong-answer solvers are the misconceptions.
- worked_example: a task whose "solution_template_md" is a complete worked solution that explains every step and why, written to be read before the student tries a task. The hints can be empty.
When you are given a source task and its solution from the course, generalise it: keep the kind of task, the difficulty and the notation, replace the concrete numbers with parameters, and make the generator reproduce tasks like the original. When there is no source task, write the template from the lecture material that you are given.`;
