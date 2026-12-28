# Security policy

## Reporting a vulnerability

Please do not report security problems in public issues, pull requests or discussions.

- GitHub: **Security → Report a vulnerability** on https://github.com/HoneyMeta/SmartPresales, or
- e-mail **dev@honeymeta.com** with the subject `SECURITY: <short description>`.

Include the version, the component (client, Chrome extension, product pack), steps to reproduce and the
impact you expect.

- We confirm receipt within 3 working days and send a first assessment within 10 working days.
- We agree a disclosure date with you. By default we publish an advisory when a fixed release is available, and no later
  than 90 days after the report. We credit you unless you prefer not to be named.

Security fixes go into the latest release and the default branch.

## How it is built

These are design decisions, not vulnerabilities. Please take them into account before you report.

- **What the demo may open.** The client and the extension both refuse addresses outside the host list of the product
  pack. Product packs contain data only; commands such as "reset the demo data" are set on each computer and never come
  from a pack. Still, a pack decides what is clicked in your demo system: read packs from people you do not know.
- **Local connection.** The client listens on `127.0.0.1` for its own extension and accepts only the fixed extension ID
  as `Origin`. The phone remote listens on the local network, only when it is switched on; its address contains a random
  token that changes at every start.
- **API keys and demo passwords** are encrypted with the operating system's user key (Electron `safeStorage`). Another
  program running as the same Windows user can decrypt them. The interface only ever receives the last four characters.
- **What leaves the computer.** Questions, the passages found for them and narration go to the model and speech services
  you configured, and nowhere else. With the offline models and the Windows voice, nothing leaves the computer.
- **Meetings.** Recordings and transcripts stay on the computer. With automatic help switched on, which happens per meeting,
  what the customer says goes to the model you chose for judging, as text and with phone numbers, passwords and links removed.
- **Updates.** The client reads one public file with the newest version, without an account or anything that identifies the
  computer; this can be switched off. The file is signed, and the installer is checked against it before it is started.
  Nothing is downloaded or installed without a click.
