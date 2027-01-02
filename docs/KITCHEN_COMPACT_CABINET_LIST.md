# Compact cabinet contents

When a mapped cabinet or object is selected in My kitchen, its current stock placements appear in one alphabetically sorted list of product names. Each row has an explicit, accessible disclosure action; its existing stock card, quantities, consume, move, freezer, edit/delete, and canonical product detail actions are available when expanded. Ordinary inventory and the kitchen's all-locations view retain their existing layouts.

The local cabinet search filters by product name (case/accent insensitive) within the selected location, keeps localized alphabetical order and exact stock IDs, and does not change the global inventory search, selected furniture, or underlying records. Changing furniture resets the local query and disclosure state; an active editor remains visible even if a filter excludes it. No storage writes occur on search or disclosure.

Validation: DE/ES/EN labels, integration fixtures including 27 products and filtering/sorting, and mobile/desktop browser scenarios cover the actual cabinet view. Existing authenticated transfer and shared product-detail scenarios use the new explicit disclosure before acting. No schema migration.
