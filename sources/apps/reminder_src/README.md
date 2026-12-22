# Hecos Reminder

Time-based reminder scheduler with spoken TTS alerts, WebUI notifications, and snooze support.

## Key Features

- **Natural Scheduling**: Supports relative delays (*in 15 minutes*, *in 2 hours*) and exact dates/times.
- **Simple & Interactive Modes**: Fire quick one-shot alerts or interactive prompts with snooze/dismiss actions.
- **Persistent Scheduler**: Survives restarts cleanly by restoring pending reminders from the local database.

## Commands & Voice Examples

| Command | Aliases | Description |
| :--- | :--- | :--- |
| `/reminder <when> <text>` | `/ricorda`, `/promemoria` | Create a new scheduled reminder |
| `/reminder_simple` | `/ricorda_simple` | Create a lightweight alert-only reminder |
| `/reminder_interactive` | — | Create a reminder with confirmation/snooze |

- **Voice / Chat**: *"Remind me at 18:00 to call Paolo"*, *"Cancel my 18:00 reminder"*.

## Configuration & Dependencies

- Standalone scheduler; also used by **Calendar** for event alerts.
