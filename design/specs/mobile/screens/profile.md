---
id: profile
route: Profile
variants: [happy, error]
description: What other people see of me.
---

# Profile

Story 40.

## Layout

- **Header**: back, "Profile", Save
- **Avatar**: large, with an edit pencil → media picker
- **Fields**: Name (required). Nothing else is collected: this screen is what others see, and a
  field nobody else would see has no place on it
- **Privacy notice**: inline text about what is shared with peers
- **Rows**: Settings, My network

## Behaviours

- Save → validates that a name is present, persists, returns
- Back with unsaved changes → confirm discard
- No avatar → initials
- Empty name on save → highlight the name field
