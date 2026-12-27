# CyberForge: Zero-to-Root build prompt

Revised December 27, 2026

## Role and goal

Build **CyberForge: Zero-to-Root**, a browser-based terminal game that teaches offensive and defensive cybersecurity in 12 stages, inside a fully simulated world. It must run locally with `npm install && npm start`, with or without a Gemini API key.

## How to work

Build in three phases. Finish and test each phase, report what works and what doesn’t, then wait for my go-ahead.

1. Engine, schema, UI shell, mentor, and Stages 1–3
2. Stages 4–7 and their inspector panels
3. Stages 8–12, procedural sandbox and adaptive alerts

A smaller number of complete stages is better than 12 shallow ones. No placeholders or fake “coming soon” commands. In phase 1, later stages appear as locked in the roadmap.

## Stack

- Node.js (current LTS) with Express, bound to `127.0.0.1`
- SQLite through `better-sqlite3`, with all engine queries parameterized
- Plain HTML, CSS and JavaScript on the front end, with no build step
- Gemini through the `@google/genai` SDK, model `gemini-helium`, minimal thinking

## Safety rules

These override every feature below.

- All targets are fictional hosts in `10.13.37.0/24` or mock database rows. The cloud metadata address `169.254.169.254` exists only as simulated text.
- The terminal is a command parser written in JavaScript. Never pass player input to `child_process`, `eval`, `Function` or the real filesystem.
- Game code makes no network requests to targets. The only outbound call is to the Gemini API.
- Malware samples are inert text metadata, never executable files.
- XSS drills render in a sandboxed iframe without `allow-same-origin`. All other player and model text is escaped.
- The API key stays on the server, read from `GEMINI_API_KEY`.

## Database

Use foreign keys, constraints and an idempotent seed script. Provide `npm run reset`.

| Table | Key contents |
| --- | --- |
| `player_state` | handle, current\_stage, xp, credits, cpu\_level (1–5), ram\_level (1–5), trace\_level (0–100) |
| `stages` | stage\_number, title, tool\_name, category, defensive\_summary |
| `resources` | stage\_number, title, url, summary |
| `tool_manuals` | stage\_number, command\_pattern, flag, description, example\_usage, pro\_tip |
| `stage_missions` | stage\_number, step\_order (1–5), mission\_type, briefing, check\_type, check\_target, xp\_reward, credit\_reward, three tiered hints |
| `mission_progress` | mission\_id, status, attempts, hints\_used, completed\_at |
| `command_history` | command, output\_summary, stage\_number, created\_at |
| `unlocked_tools` | tool\_name, unlocked\_at |
| `worlds` | campaign or procedural, company name, seed |
| `nodes` | world\_id, ip\_address, hostname, os\_type, stage\_unlock, is\_discovered, is\_compromised |
| `ports` | node\_id, port\_number, protocol, state, service\_name, banner\_version, vuln\_type, is\_patched |
| `virtual_files` | node\_id (null for the player’s home), file\_path, permissions, owner, content, is\_hidden |
| `server_logs` | node\_id, source\_ip, log\_source, severity, event\_text, mitre\_ttp, created\_at |
| `player_rules` | Suricata rules, with their last test result |
| `cloud_assets` | simulated S3 buckets, objects and IAM policies |
| `malware_samples` | mock hashes, strings, macros, behaviour tree and IOCs |

## Core rules

**Progression.** Each stage has five steps in order: Drill 1, Drill 2, Drill 3, Boss Lab, Blue-Team Defense. All five are required to advance. Check outcomes (a flag found, a port identified, a rule matching the right traffic), not exact command strings, so any valid approach passes.

**Manuals.** `man <tool>` and `cheatsheet <tool>` cover every flag the simulator supports and the common real-world ones. Label those that are reference only. An unsupported flag returns a clear message, never invented output.

**Economy.** Missions award XP and credits. `upgrade cpu` speeds up cracking. `upgrade ram` allows larger wordlists.

**Trace.** Noisy actions raise it, so `nmap -T5` costs far more than `-T1`. Above 75, defenders react. At 100, the current mission restarts and trace drops to 50, with XP kept. `clearlogs` lowers trace on compromised nodes, and its manual entry explains how real defenders detect log tampering.

**Sandbox unlock.** A setting opens any built stage for practice without awarding campaign XP.

## Stages

| Stage and tools | Must teach | Blue-Team step |
| --- | --- | --- |
| 1. Linux: `ls`, `cd`, `cat`, `grep`, `find`, `chmod`, pipes | hidden files, rwx and octal permissions, recursive search, `find -name` and `-perm` | tighten unsafe file permissions |
| 2. `nmap`, `nbtscan` | `-sn`, port states, `-sT`, `-sS`, `-sU`, `-sV`, `-O`, `--script=vuln`, `-T1` to `-T5`, NetBIOS | close or filter exposed services |
| 3. `crypto`, `hashcat-sim` | base64, hex, XOR, Caesar, encoding vs encryption vs hashing, ECB vs CBC demo, real MD5 and SHA-256 dictionary and rule attacks on a small seeded `rockyou_mini.txt` | choose salted, slow password hashing |
| 4. `curl`, `burp-sim` | methods, status codes, key headers, Repeater, Intruder, JWT `alg: none` and weak secrets, XSS | fix token validation and output encoding |
| 5. `sqli-console`, `sqlmap-sim` | auth bypass, `ORDER BY`, `UNION SELECT`, error-based and boolean-blind, `-u`, `--dbs`, `--tables`, `--dump` | rewrite the query with parameters |
| 6. `ffuf-sim`, `lfi-probe` | directory fuzzing, traversal, `....//` bypass, null bytes, log poisoning | canonicalise and allowlist paths |
| 7. `msfconsole-sim`, `nc` | `search`, `use`, `show options`, `set`, `exploit`, staged vs stageless, reverse vs bind shells | patch and restrict outbound traffic |
| 8. `linpeas-sim`, `sudo` | `id`, `uname -a`, `sudo -l`, SUID files, writable cron jobs, secrets in `.env` and history | harden sudoers, cron and secrets |
| 9. `aws-sim` | S3 enumeration, public objects, IAM review, metadata credential leakage | block public access, least privilege, IMDSv2 |
| 10. `tcpdump-sim`, `suricata` | handshakes, HTTP payloads, SYN floods, writing rules against replayed traffic from Stages 2, 5 and 7 | rules catch attacks without flagging benign traffic |
| 11. `siem`, `mitre` | KQL-style filters, time windows, spikes, timelines, ATT&CK T1046, T1190, T1059, T1068 | submit a mapped incident timeline |
| 12. `triage`, `virustotal-sim`, `oledump-sim` | strings, VBA macros, hash lookups, behaviour trees, IOCs | choose containment and recovery actions |

## Additional tools

Add these widely used tools as simulators inside the existing stages. Each gets a `man` page and one bonus drill that awards XP but isn’t required to advance. Build each with its stage’s phase.

| Stage | Added tools | What to practise |
| --- | --- | --- |
| 1. Linux | `ss`, `ps`, `ssh` | find listening services and processes, log in with a key |
| 2. Recon | `whois`, `dig`, `enum4linux`, `nessus-sim` | domain and DNS lookups, SMB enumeration, reading a vulnerability scan |
| 3. Passwords and crypto | `john`, `aircrack-sim` | cracking hash files, auditing a simulated Wi-Fi handshake capture |
| 4. Web | `zap-sim`, `hydra-sim` | automated web scanning, testing a mock login against a small wordlist |
| 6. Web enumeration | `gobuster-sim`, `nikto-sim` | finding hidden directories and server misconfigurations |
| 8. Privilege escalation | `bloodhound-sim` | tracing attack paths in a mock Active Directory graph |
| 9. Cloud | `prowler-sim`, `trivy-sim` | cloud configuration audits, container image scanning |
| 10. Network defence | `wireshark-sim`, `zeek-sim`, `snort-sim` | display filters, connection logs, comparing Snort and Suricata rules |
| 11. SIEM | `splunk-sim` | basic SPL searches beside the KQL-style queries |
| 12. Malware and forensics | `yara-sim`, `volatility-sim`, `ghidra-sim`, `autopsy-sim` | writing detection rules, memory triage, reading mock disassembly, building a disk timeline |

All of them run on seeded mock data only, under the same safety rules.

## Wireless and network attack track

This optional track expands the `aircrack-sim` entry in Stage 3. It runs against fictional access points and clients, with a Blue-Team step after the attacks. Build it in phase 3.

| Tools | What to practise | Defence to learn |
| --- | --- | --- |
| `airmon-ng`, `airodump-ng` | monitor mode, finding networks, channels and clients | know what your access points reveal |
| `aireplay-ng`, `aircrack-ng` | capturing a WPA2 handshake after deauthentication, then a wordlist attack | long passphrases, WPA3, protected management frames |
| `wifite`, `reaver` | automated auditing, WPS PIN weaknesses | disable WPS |
| `kismet` | spotting rogue and evil-twin access points | wireless intrusion detection |
| `bettercap`, `ettercap` | ARP spoofing and interception on a mock LAN | dynamic ARP inspection, TLS |
| `responder`, `netexec`, `impacket-sim` | captured Windows authentication, SMB enumeration | disable LLMNR, require SMB signing |
| `masscan`, `theharvester` | fast port sweeps, gathering public information on a fictional company | rate alerts, limit exposed data |

These are all simulators that use the real command names and flags. They never touch a network adapter, send packets or run the real programs. Store access points, clients and captures as seeded database rows.

## SQL injection sandbox

Stage 5 runs real player SQL, so isolate it physically.

- Keep `sandbox_vuln_app_users` (id, username, password\_hash, role, secret\_note) in its own database file, containing only mock data.
- Open it read-only, allow a single statement per request, and reject `ATTACH` and `PRAGMA`.
- Run queries in a worker thread with a time limit and row cap, so a runaway query can’t freeze the server.
- `sqlmap-sim` reports only on this database.

## Gemini features

- `mentor <question>` uses the current stage, active mission and last five commands. It explains why, gives hints in three tiers, and doesn’t reveal the answer early. Never send it the answer key.
- `sandbox new` creates a fictional company with hosts, email clues, logs and vulnerabilities. Require JSON matching a schema, validate addresses, sizes and vulnerability types, check that it is solvable, then insert it with parameterized queries. Never execute SQL written by the model.
- When trace passes 75, generate one SOC alert or simulated firewall change per crossing.

If the key is missing or a call fails or times out, fall back to seeded hints, template worlds and canned alerts. The campaign must never depend on the model.

## Interface

- Terminal on the left (65%): dark CRT style that stays readable, up and down history, Tab completion for commands and virtual paths, coloured output, ASCII progress bars, `man` pager
- HUD on the right (35%) with tabs for Mission Tracker, Network Map (drawn from `nodes` and `ports`), Inspector (Repeater, SQLi portal, rule tester, triage view) and Study Library
- Status bar with handle, stage, credits, XP, CPU and trace meter
- `help` and `stages` commands, a short first-run tutorial, keyboard access, and a stacked layout on narrow screens

## Study resources

Use Gerald Auger’s list as the starting source: https://github.com/gerryguy311/Free_CyberSecurity_Professional_Development_Resources

Also cover these per stage: (1) Linux Journey, Ryan’s Tutorials, CMD Challenge; (2) Nmap and nbtscan cheat sheets; (3) Stanford Cryptography I, Cryptopals; (4) PortSwigger Web Security Academy, Hacker101, Stanford CS 253, alert(1) to win; (5) pentestmonkey, Hacksplaining; (6) highon.coffee LFI; (7) Metasploit Unleashed, reverse shell cheat sheets; (8) Ignitetechnologies privilege escalation; (9) flAWS.cloud; (10) Suricata training, NYU threat detection; (11) Elastic training, MITRE ATT&CK CTI training; (12) VirusTotal, Any.Run, document analysis and reverse engineering cheat sheets.

Include a URL only if you have verified it. Otherwise list the name, mark the link as unverified and tell me. Never guess one.

## Done means

For each phase:

- A fresh clone installs and runs with no API key
- An automated test completes all five steps of every built stage from a clean database
- Tests show that shell input can’t reach the host, and that SQLi payloads can’t touch engine tables or hang the server
- A short README covers setup, reset, architecture and how to add a stage

State any assumption you make. If a requirement can’t be met, say so instead of faking it.
