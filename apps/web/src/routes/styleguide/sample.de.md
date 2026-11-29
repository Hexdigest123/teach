# Eigenwerte einer Matrix

Eine Zahl $\lambda$ heißt **Eigenwert** von $A \in \mathbb{R}^{n \times n}$, wenn es einen Vektor $v \neq 0$ gibt mit

$$
A v = \lambda v .
$$

Die Eigenwerte sind genau die Nullstellen des charakteristischen Polynoms:

$$
\chi_A(\lambda) = \det(A - \lambda I) = 0
$$

## Beispiel

Für $A = \begin{pmatrix} 2 & 1 \\ 1 & 2 \end{pmatrix}$ gilt $\chi_A(\lambda) = \lambda^2 - 4\lambda + 3$.

| Eigenwert       | Eigenvektor    |
| --------------- | -------------- |
| $\lambda_1 = 1$ | $(1, -1)^\top$ |
| $\lambda_2 = 3$ | $(1, 1)^\top$  |

1. Charakteristisches Polynom aufstellen.
2. Nullstellen bestimmen.
3. Für jeden Eigenwert das System $(A - \lambda I)\,v = 0$ lösen.

> Eine reelle symmetrische Matrix hat nur reelle Eigenwerte.

Mit `numpy` lässt sich das Ergebnis prüfen:

```python
import numpy as np

np.linalg.eigvalsh(np.array([[2, 1], [1, 2]]))  # [1., 3.]
```
