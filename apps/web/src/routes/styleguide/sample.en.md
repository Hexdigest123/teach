# Eigenvalues of a matrix

A number $\lambda$ is called an **eigenvalue** of $A \in \mathbb{R}^{n \times n}$ if there is a vector $v \neq 0$ with

$$
A v = \lambda v .
$$

The eigenvalues are exactly the roots of the characteristic polynomial:

$$
\chi_A(\lambda) = \det(A - \lambda I) = 0
$$

## Example

For $A = \begin{pmatrix} 2 & 1 \\ 1 & 2 \end{pmatrix}$ we get $\chi_A(\lambda) = \lambda^2 - 4\lambda + 3$.

| Eigenvalue      | Eigenvector    |
| --------------- | -------------- |
| $\lambda_1 = 1$ | $(1, -1)^\top$ |
| $\lambda_2 = 3$ | $(1, 1)^\top$  |

1. Write down the characteristic polynomial.
2. Find its roots.
3. For each eigenvalue, solve the system $(A - \lambda I)\,v = 0$.

> A real symmetric matrix has only real eigenvalues.

The result can be checked with `numpy`:

```python
import numpy as np

np.linalg.eigvalsh(np.array([[2, 1], [1, 2]]))  # [1., 3.]
```
