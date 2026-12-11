import React, { useEffect, useState } from "react";
import { MultiSelect } from "@blueprintjs/select";
import { MenuItem } from "@blueprintjs/core";

interface PageOption {
  label: string;
  value: string;
}

const MAX_SEARCH_RESULTS = 50;
const PAGE_SEARCH_QUERY = `
  [:find [(pull ?page [:block/uid :node/title]) ...]
   :in $ ?query
   :where
   [?page :node/title ?title]
   [(clojure.string/includes? ?title ?query)]]
`;

export function ClientConfig({
  selected,
  onSave,
}: {
  selected: PageOption[];
  onSave: (tabs: PageOption[]) => void;
}) {
  const [selectedPages, setSelectedPages] = useState<PageOption[]>(selected);
  const [filteredPages, setFilteredPages] = useState<PageOption[]>([]);
  const [query, setQuery] = useState("");

  useEffect(() => setSelectedPages(selected), [selected]);

  useEffect(() => {
    let current = true;
    setFilteredPages([]);
    if (!query.trim()) return;

    const timeout = setTimeout(async () => {
      try {
        // Keep user text out of the query syntax (quotes and slashes are valid
        // page-title characters). Do not fetch every page when settings opens.
        const results = await window.roamAlphaAPI.data.async.fast.q(
          PAGE_SEARCH_QUERY,
          query
        );
        if (!current) return;
        setFilteredPages(
          results.slice(0, MAX_SEARCH_RESULTS).map((item) => ({
            label: item[":node/title"] as string,
            value: item[":block/uid"] as string,
          }))
        );
      } catch (error) {
        if (!current) return;
        console.error("Tabs and Panels: could not search pages", error);
        setFilteredPages([]);
      }
    }, 300);

    // Roam's query API has no abort signal. Discard an obsolete result and
    // cancel its debounce timer both on query changes and on unmount.
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [query]);

  const saveSelection = (pages: PageOption[]) => {
    setSelectedPages(pages);
    onSave(pages);
  };

  const handleItemSelect = (item: PageOption) => {
    saveSelection(
      selectedPages.some((page) => page.value === item.value)
        ? selectedPages.filter((page) => page.value !== item.value)
        : [...selectedPages, item]
    );
  };

  const handleRemove = (_label: React.ReactNode, index: number) => {
    const item = selectedPages[index];
    if (item) {
      saveSelection(selectedPages.filter((page) => page.value !== item.value));
    }
  };

  return (
    // Inherit the settings dialog's light or dark mode rather than forcing dark.
    <section>
      <MultiSelect<PageOption>
        items={filteredPages}
        itemsEqual="value"
        selectedItems={selectedPages}
        itemPredicate={() => true}
        itemRenderer={(item, { handleClick, modifiers }) => {
          const isItemSelected = selectedPages.some(
            (page) => page.value === item.value
          );
          return (
            <MenuItem
              active={modifiers.active}
              icon={isItemSelected ? "tick" : "blank"}
              key={item.value}
              onClick={handleClick}
              text={item.label}
              shouldDismissPopover={false}
            />
          );
        }}
        onItemSelect={handleItemSelect}
        tagRenderer={(item) => item.label}
        onQueryChange={setQuery}
        tagInputProps={{
          onRemove: handleRemove,
          rightElement:
            selectedPages.length > 0 ? (
              <button
                type="button"
                className="bp3-button bp3-minimal bp3-icon-cross"
                onClick={() => saveSelection([])}
                aria-label="Clear selection"
              />
            ) : undefined,
          placeholder: "Select pages...",
        }}
        placeholder="Select pages..."
        noResults={<MenuItem disabled text="No results." />}
        resetOnSelect={true}
      />
    </section>
  );
}
