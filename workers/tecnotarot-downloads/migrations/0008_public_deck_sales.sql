-- TA-362 (02/01/2027): vendas de baralhos por loja. So numeros: nenhum pedido, comprador ou valor.
-- public_deck_sales.sales so aumenta (regra no UPDATE do Worker tecnotarot-store-stats).
CREATE TABLE IF NOT EXISTS public_deck_sales (
  deck TEXT NOT NULL,
  source TEXT NOT NULL,
  sales INTEGER NOT NULL DEFAULT 0 CHECK (sales >= 0),
  last_read INTEGER,
  last_ok_at_utc TEXT,
  last_try_at_utc TEXT,
  last_note TEXT,
  last_error TEXT,
  PRIMARY KEY (deck, source)
);
-- RuStore: a API so lista faturas de um dia por vez.
CREATE TABLE IF NOT EXISTS deck_sales_days (
  deck TEXT NOT NULL,
  source TEXT NOT NULL,
  day TEXT NOT NULL,
  sales INTEGER NOT NULL CHECK (sales >= 0),
  final INTEGER NOT NULL DEFAULT 0,
  checked_at_utc TEXT NOT NULL,
  PRIMARY KEY (deck, source, day)
);
