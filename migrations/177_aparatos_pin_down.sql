-- Reversa de la 177 · Aparatos dados de alta para entrar con PIN. Solo a
-- mano, con psql, y a propósito: borra los aparatos registrados, así que
-- nadie podrá entrar con PIN hasta volver a darlos de alta. Antes de correrla,
-- regresar el código a uno que no lea esta tabla (sin ella, una sesión abierta
-- con PIN se rechaza: el servidor falla cerrado).

DROP TABLE IF EXISTS aparatos_pin;
