-- 在素材图上加文字做成的成图：记住底图和文字图层，之后能再改
alter table assets
  add column derived_from uuid references assets(id) on delete set null,
  add column design jsonb;
create index assets_derived_from_idx on assets(derived_from) where derived_from is not null;
comment on column assets.derived_from is '成图用的底图（素材库里的另一条）';
comment on column assets.design is '加字编辑器的图层和画布设置，用来再次编辑';
