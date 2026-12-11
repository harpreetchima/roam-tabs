type Disposer = () => void | Promise<void>;
let uninstalls: Disposer[] = [];
let uninstalling: Promise<void> | undefined;

export const extension_helper = {
  on_uninstall: (cb: Disposer) => {
    uninstalls.push(cb);
    return () => {
      uninstalls = uninstalls.filter((dispose) => dispose !== cb);
    };
  },
  uninstall(): Promise<void> {
    if (uninstalling) return uninstalling;
    // Detach this lifecycle's callbacks before awaiting any of them. A later
    // onload may register its own callbacks in the same module instance.
    const pending = uninstalls.slice().reverse();
    uninstalls = [];
    uninstalling = (async () => {
      for (const dispose of pending) {
        try {
          await dispose();
        } catch (error) {
          console.error("Tabs and Panels cleanup failed:", error);
        }
      }
    })().finally(() => {
      uninstalling = undefined;
    });
    return uninstalling;
  },
};

export function copyToClipboard(text: string) {
  try {
    navigator.clipboard.writeText(text).then(() => {
    });
  } catch (e) {
    oldCopyToClipboard(text);
  }
  function oldCopyToClipboard(text: string) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    document.body.removeChild(textarea);
  }
}
export const appendToTopbar = (name: string) => {
  //Add button (thanks Tyler Wince!)
  var nameToUse = name; //Change to whatever

  var checkForButton = document.getElementById(nameToUse + "-icon");
  if (!checkForButton) {
    checkForButton = document.createElement("span");
    var roamTopbar = document.getElementsByClassName("rm-topbar");
    var nextIconButton = roamTopbar[0].lastElementChild;
    var flexDiv = document.createElement("div");
    flexDiv.className = "rm-topbar__spacer-sm";
    nextIconButton.insertAdjacentElement("afterend", checkForButton);
  }
  return checkForButton;
};
