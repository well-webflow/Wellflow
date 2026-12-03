-- Records which flow started each in-flight authorization.
--
-- The callback has to tell two situations apart: a popup the Designer Extension opened, which
-- it may close so the panel can carry on, and a Marketplace install that lands in an ordinary
-- tab, where closing the window leaves the user with nothing. The marker is written here when
-- the state is minted, not read from the callback's query string, where anyone could set it.
--
-- Existing rows predate the column and take the default, which is the safe one: the callback
-- shows a page that stays open rather than closing a window someone is reading.
ALTER TABLE oauth_states ADD COLUMN flow TEXT NOT NULL DEFAULT 'marketplace';
