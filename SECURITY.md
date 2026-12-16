# Security

- Member and admin tokens are random, shown once, and stored only as
  SHA-256 hashes with timing-safe comparison.
- The audit log is hash-chained; tampering with stored history breaks
  verification (`openparley audit <room>`).
- `--open` mode disables authentication. Use it only on localhost.
- OpenParley speaks plain HTTP. Put a TLS reverse proxy in front of it
  before exposing it beyond your own machine, and treat member tokens
  like passwords.
- Found a vulnerability? Open a GitHub issue with the label `security`
  (without exploit details) or contact the maintainer privately.
