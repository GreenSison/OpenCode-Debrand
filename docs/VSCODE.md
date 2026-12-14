# VS Code terminal branding

This documents the VS Code side of the ClosedNuke debranding. These settings
are **user-scoped**; terminal profile settings do not work in workspace
settings (VS Code marks them `restricted`).

## User settings

File: `%APPDATA%\Code\User\settings.json`

Relevant settings:

```jsonc
{
  "terminal.integrated.profiles.windows": {
    "ClosedNuke": {
      "source": "PowerShell",
      "args": ["-NoExit", "-Command", "opencode"],
      "overrideName": true,
      "icon": "flame",
      "color": "terminal.ansiCyan"
    }
  },
  "terminal.integrated.defaultProfile.windows": "PowerShell",
  "terminal.integrated.tabs.title": "${sequence}",
  "terminal.integrated.confirmOnKill": "never"
}
```

What each does:

- `ClosedNuke` profile: opens PowerShell, runs `opencode`, keeps the shell open
  after opencode exits (`-NoExit`).
- `overrideName: true`: keeps the tab name **ClosedNuke** instead of switching
  to the running process name.
- `icon: "flame"` + color: flame codicon, cyan.
- Default profile remains **PowerShell**, so normal new terminals are not
  branded.
- `tabs.title: "${sequence}"`: makes the tab title follow the terminal title
  sequence set by the PowerShell wrapper.
- `confirmOnKill: "never"`: suppresses the "terminate running processes?"
  dialog when closing editor-area terminals.

## Keybinding

File: `%APPDATA%\Code\User\keybindings.json`

```json
[
  {
    "key": "ctrl+alt+o",
    "command": "workbench.action.terminal.newWithProfile",
    "args": {
      "profileName": "ClosedNuke",
      "location": "editor"
    }
  }
]
```

- `location: "editor"` opens the terminal in the main editor area.
- Use `"panel"` to open it in the bottom panel instead.
- The keybinding is global. If another application captures
  `Ctrl+Alt+O`, pick another chord.

## PowerShell wrapper (name only)

Files:

- `%USERPROFILE%\Documents\WindowsPowerShell\Microsoft.PowerShell_profile.ps1`
- `%USERPROFILE%\Documents\PowerShell\Microsoft.PowerShell_profile.ps1`

The wrapper covers typing `opencode` in a normal PowerShell terminal. It
changes the tab **title** only; the icon stays the PowerShell icon.

```powershell
# >>> ClosedNuke terminal title >>>
function opencode {
    $esc = [char]27
    $bel = [char]7
    $previous = $null
    try { $previous = $Host.UI.RawUI.WindowTitle } catch {}
    try {
        try { $Host.UI.RawUI.WindowTitle = 'ClosedNuke' } catch {}
        [Console]::Write("$esc]0;ClosedNuke$bel")
        $found = Get-Command opencode.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) {
            & $found.Source @args
        } else {
            & (Join-Path $env:APPDATA 'npm\opencode.cmd') @args
        }
    } finally {
        if ($previous) {
            try { $Host.UI.RawUI.WindowTitle = $previous } catch {}
            [Console]::Write("$esc]0;$previous$bel")
        }
    }
}
# <<< ClosedNuke terminal title <<<
```

## OpenCode CLI setting

File: `%USERPROFILE%\.config\opencode\cli.json`

```jsonc
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "terminal": {
    "title": false
  }
}
```

Disabling OpenCode's terminal title prevents it from overwriting the
ClosedNuke title while running.

## Behavior summary

| Action | Tab name | Icon |
|---|---|---|
| New terminal (default PowerShell) | PowerShell / shell title | PowerShell |
| `Ctrl+Alt+O` | ClosedNuke | flame |
| Type `opencode` in normal PowerShell | ClosedNuke | PowerShell |
| Exit opencode | previous title restored | profile icon |

## Limitations

- VS Code terminal tab icons are tied to the terminal **profile** or **task**,
  not the running command. There is no supported per-command icon switch.
- A true per-command icon change requires a VS Code extension using non-public
  APIs or a patched/forked VS Code.
- `confirmOnKill: "never"` applies to all terminals, not just ClosedNuke.
  If you want the confirmation for other terminals, set it back to `"editor"`
  and open ClosedNuke in the panel (`"location": "panel"`), because the default
  `"editor"` value only prompts for editor-area terminals.
- Terminal profile settings must be in user settings; workspace settings are
  ignored.
