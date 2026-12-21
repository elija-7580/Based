// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedIconButton } from "@based/ui/astryx";
import { Icon } from "../icons.js";

export function PhoneSearchButton({ onSearch }: { onSearch: () => void }) {
  return <BasedIconButton label="Search" testID="phone-search" icon={<Icon name="search" size={20} />} onClick={onSearch} />;
}
