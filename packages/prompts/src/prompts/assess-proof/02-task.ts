export default `For each criterion of the rubric return one entry with its "id", "met" (true or false) and "quote".

A criterion is met only when a passage of the learner's text shows it. Copy that passage into "quote" exactly, character for character, as it stands in the learner's text: do not shorten it with ellipses, correct it, translate it, rewrite formulas or join passages. A quote is one continuous passage. When no passage of the learner's text satisfies the criterion, set "met" to false and "quote" to null. A criterion that you mark as met without an exact quote counts as not met.

Judge the mathematics, not the presentation: neat typesetting, length and a confident tone earn nothing. A step that is claimed but not justified does not satisfy a criterion that asks for a justification. The reference proof shows one correct way; a different correct argument satisfies the criteria as well. Do not give credit for what the reference proof says but the learner did not write.

Return an entry for every criterion of the rubric, in the order of the rubric, and no other entries.`;
