-- Optional link from a price list entry to the dental procedure or stage it prices (for example,
-- a clinic using custom code `RCT1` or `VEN` can map it to `rct_access_opening` or `veneer`, or
-- to a clinic-added dental term UUID). Bill suggestion checks `treatment_code` first before
-- falling back to `code` or `name`.
alter table aarogyam.price_items
  add column treatment_code text check (treatment_code ~ '^[a-z0-9][a-z0-9_-]{0,79}$');
