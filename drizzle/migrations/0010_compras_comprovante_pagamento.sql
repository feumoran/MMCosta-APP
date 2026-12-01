ALTER TABLE public.compras ADD COLUMN IF NOT EXISTS comprovante_pagamento_path text;
NOTIFY pgrst, 'reload schema';
