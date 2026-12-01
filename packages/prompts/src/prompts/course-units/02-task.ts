export default `Group the listed skills into units, the stages of the path a learner walks through. A unit is a topic of about 4 to 8 skills that belong together; never fewer than 2 or more than 10. The skills are listed in an order that respects their prerequisites; keep close to it.

Rules:
- Every skill of the list is in exactly one unit, named by its slug. Use only slugs from the list.
- A "requires" edge "A -> B" means A is needed before B: A comes in an earlier unit than B, or earlier in the same unit.
- List the units in the order a learner meets them, and the skills of each unit in the order they are learned.
- "title": the topic of the unit in a few words, in the language of the course, like "Supply and demand" or "Angebot und Nachfrage". Never a number or a word like "Unit 1", "Part 2" or "Basics" alone.
- "summary": one short sentence in the language of the course on what the learner can do after the unit, or null.`;
