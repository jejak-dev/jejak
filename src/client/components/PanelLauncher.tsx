import { formatCount } from "../lib/format";
import type { LauncherTool } from "../lib/panel-launcher";
import type { PanelTab } from "../lib/panel-prefs";
import { Icon } from "./Icon";

export interface PanelLauncherProps {
  tools: readonly LauncherTool[];
  onOpen: (id: PanelTab) => void;
}

/**
 * Peluncur alat panel: daftar baris di tengah area isi saat belum ada tab.
 * Klik sebuah baris membuka alat itu sebagai tab baru.
 */
export function PanelLauncher({ tools, onOpen }: PanelLauncherProps) {
  return (
    <div class="jk-launcher" aria-label="Alat yang dapat dibuka">
      <div class="jk-launcher-list">
        {tools.map((tool) => (
          <button
            type="button"
            class="jk-launcher-item"
            key={tool.id}
            title={tool.label}
            aria-label={tool.keys === undefined ? tool.label : `${tool.label} (${tool.keys})`}
            onClick={() => onOpen(tool.id)}
          >
            <Icon name={tool.icon} />
            <span class="jk-launcher-label">{tool.label}</span>
            {tool.count !== undefined && tool.count > 0 && (
              <span class="jk-launcher-count">{formatCount(tool.count)}</span>
            )}
            {tool.keys !== undefined && <span class="jk-launcher-keys">{tool.keys}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
