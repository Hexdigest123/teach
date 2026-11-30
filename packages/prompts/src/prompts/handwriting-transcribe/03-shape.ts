export default `The user message names the kind of answer. Fill only the fields of that kind and leave all other fields empty: null for a single part, an empty list for a list.

Kind "formula": "final_answer" is the final result, the last line that the learner marked or wrote as the answer. Put the earlier lines into "steps" as well when there are some.
Kind "set": "final_answer" is the set, as written, in one LaTeX string.
Kind "matrix": "matrix" holds the rows of the matrix, each row a list of its entries. "final_answer" is null.
Kind "steps": "steps" holds every line of the derivation, first to last, one entry per line. "final_answer" is the last line.
Kind "gaps": "gaps" holds one entry per gap id that the user message lists, with the text written for that gap. Leave out an id that has no text on the paper.
Kind "code": "code" holds the program as written, with its line breaks and indentation.`;
