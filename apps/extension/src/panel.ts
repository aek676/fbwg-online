export interface Panel {
  status(text: string): void;
  hideSetup(): void;
  /** Shows a button to return to the room where the player was. */
  offerReturn(code: string, action: () => void): void;
}

interface Actions {
  create(): void;
  join(code: string): void;
}

const HTML = `
  <style>
    div { font: 14px sans-serif; color: #fff }
    #box { background: #000b; border-radius: 8px; padding: 8px 10px }
    #setup { display: flex; gap: 6px; margin-top: 6px }
    [hidden] { display: none !important }
    button, input { font: inherit; color: #000; padding: 4px 8px; border: 0; border-radius: 4px }
    button { background: #e8a33d; cursor: pointer }
    input { width: 70px; background: #fff; text-transform: uppercase }
  </style>
  <div id="box">
    <div id="status">Play online</div>
    <div id="setup">
      <button id="return" hidden></button>
      <button id="create">Create room</button>
      <input id="code" placeholder="Code" maxlength="5">
      <button id="join">Join</button>
    </div>
  </div>`;

/** The box in the corner where players create or join a room. */
export function showPanel(actions: Actions): Panel {
  const root = document.createElement("div");
  root.id = "fbwg-online";
  root.style.cssText = "position:fixed;top:8px;left:8px;z-index:2000";
  const shadow = root.attachShadow({ mode: "open" });
  shadow.innerHTML = HTML;
  const find = <T extends HTMLElement>(id: string) => shadow.getElementById(id) as T;

  // The game captures A, W and D on the window; keep them for the input.
  for (const type of ["keydown", "keyup", "keypress"])
    root.addEventListener(type, (event) => event.stopPropagation());

  const status = (text: string) => {
    find("status").textContent = text;
  };
  find("create").onclick = actions.create;
  find("join").onclick = () => {
    const code = find<HTMLInputElement>("code").value.trim().toUpperCase();
    if (code.length === 5) actions.join(code);
    else status("The code has 5 letters");
  };
  document.body.append(root);

  return {
    status,
    hideSetup: () => {
      find("setup").hidden = true;
    },
    offerReturn: (code, action) => {
      const button = find("return");
      button.textContent = `Back to room ${code}`;
      button.onclick = action;
      button.hidden = false;
    },
  };
}
