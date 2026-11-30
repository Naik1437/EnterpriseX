# Finance processing examples

All processing POSTs require the private service key header. FastAPI generates an OpenAPI contract on its internal /openapi.json route.

| Operation | Example input | Expected output |
|---|---|---|
| Journal validation | Debit 1200 by 10.1250 and credit 2100 by 10.1250 | Balanced true and equal decimal totals |
| Tax | Net 10.01 and rate 18 percent | Tax 1.8018 and gross 11.8118 |
| Reconciliation | Expected A=1 and B=2, actual B=2 and C=3 | Only A and C reported, ordered by reference |
| Journal CSV | Account,Debit,Credit followed by the balanced entries | Stable sorted rows with four decimal places |
| Executive analytics | 3 purchases, 4 sales, 2 posted invoices, 21.10 total, 10.15 stock | Stable keys and decimal strings 21.1000 and 10.1500 |

The pytest/HTTPX correctness check exports two permutations of a 500-line journal and checks identical byte output and 501 lines. It records wall time for the pair without assigning an environment-independent latency target. Analytics counts are computed before the service call and retain the Express authorization boundary.
