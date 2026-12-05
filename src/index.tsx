import { extension_helper } from "./helper";
import { initConfig, stopConfig, disposeConfig, handleNavigation, openNativeLink } from "./config";
import { disposeHorizontalApp } from "./extension";
import { disposeSwitchCommand } from "./SwitchCommand";
import { disposeSplit } from "./split/Layout";
import { disposeSplitViews } from "./split/views";
import { disposeStackApp } from "./stack";
import { initNavigationTracking } from "./hooks/useOnUidChangeElementClicked";
import { unwatchAllRoamSections } from "./hooks/useRememberLastEditedBlock";
import type { RoamExtensionAPI } from "roam-types";

async function onload({ extensionAPI }: { extensionAPI: RoamExtensionAPI }) {
  // Also safe when Roam reuses this module instead of importing a fresh bundle.
  await extension_helper.uninstall();
  // Flush settings last so a slow save cannot keep overlays/listeners mounted.
  extension_helper.on_uninstall(disposeConfig);
  extension_helper.on_uninstall(disposeStackApp);
  extension_helper.on_uninstall(disposeSplitViews);
  extension_helper.on_uninstall(disposeSplit);
  extension_helper.on_uninstall(disposeHorizontalApp);
  extension_helper.on_uninstall(disposeSwitchCommand);
  extension_helper.on_uninstall(unwatchAllRoamSections);
  let stopNavigation = () => {};
  extension_helper.on_uninstall(() => stopNavigation());
  // Disposers run in reverse: disable state work before any asynchronous cleanup.
  extension_helper.on_uninstall(stopConfig);
  try {
    initConfig(extensionAPI);
    stopNavigation = initNavigationTracking((uid, newTab) => {
      void handleNavigation(uid, newTab);
    }, openNativeLink);
  } catch (error) {
    await extension_helper.uninstall();
    throw error;
  }
}

function onunload() { return extension_helper.uninstall(); }
export default { onload, onunload };
