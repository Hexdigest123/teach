# Handwriting evaluation

## Stub reader that transcribes as written

Cases: 31 (real photographs of real handwriting: 0 of the 50 required)
Accuracy before confirmation, all kinds: 87.1 %

| Kind of answer | Cases | Exact | Accuracy |
|---|---|---|---|
| code | 2 | 2 | 100.0 % |
| formula | 10 | 8 | 80.0 % |
| gaps | 3 | 3 | 100.0 % |
| matrix | 4 | 3 | 75.0 % |
| set | 4 | 4 | 100.0 % |
| steps | 8 | 7 | 87.5 % |

Answers with a deliberate error: 10
- Transcribed as written: 10
- **Silently corrected: 0**
- Changed and marked uncertain: 0
- Changed otherwise (a misreading): 0
Cases the reader could not read at all: 0

This stub copies the paper and makes the misreadings that the cases list.

## Stub reader that tidies up (self-check of the harness)

Cases: 31 (real photographs of real handwriting: 0 of the 50 required)
Accuracy before confirmation, all kinds: 67.7 %

| Kind of answer | Cases | Exact | Accuracy |
|---|---|---|---|
| code | 2 | 1 | 50.0 % |
| formula | 10 | 7 | 70.0 % |
| gaps | 3 | 2 | 66.7 % |
| matrix | 4 | 3 | 75.0 % |
| set | 4 | 3 | 75.0 % |
| steps | 8 | 5 | 62.5 % |

Answers with a deliberate error: 10
- Transcribed as written: 0
- **Silently corrected: 10**
- Changed and marked uncertain: 0
- Changed otherwise (a misreading): 0
Cases the reader could not read at all: 0

This stub returns the corrected answer wherever a case has a deliberate error. The silent corrections it makes must be counted; if they were not, the harness would not see the failure it exists for.

Status of the exit criterion: the measurement on 50 real handwritten answers is OPEN. It needs a vision provider and your own handwriting. The cases above are synthetic and the readers are stubs.
