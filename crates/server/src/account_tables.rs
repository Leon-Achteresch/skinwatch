use serde_json::json;
use skinwatch_engine::AccountData;
use tokio_postgres::{Client, Error};

pub const ONE_AT_A_TIME: &str = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";

struct Table {
    name: &'static str,
    key: &'static str,
    rows: &'static str,
    part: &'static str,
}

const TABLES: [Table; 10] = [
    Table {
        name: "entries",
        key: "id",
        rows: "
            SELECT id, side, name, quantity, target_cents, alert_enabled, armed, in_plan,
                to_timestamp(created_at / 1000)
            FROM jsonb_to_recordset(account -> 'entries') AS given (
                id bigint, side text, name text, quantity integer, target_cents bigint,
                alert_enabled boolean, armed boolean, in_plan boolean, created_at numeric
            )",
        part: "
            'entries', (
                SELECT coalesce(jsonb_agg(to_jsonb(entry) || jsonb_build_object(
                    'created_at', (extract(epoch FROM created_at) * 1000)::bigint
                ) ORDER BY id), '[]')
                FROM entries entry
            )",
    },
    Table {
        name: "alerts",
        key: "id",
        rows: "
            SELECT id, entry_id, market_name, total_cents, target_cents, url, to_timestamp(at / 1000), seen
            FROM jsonb_to_recordset(account -> 'alerts') AS given (
                id bigint, entry_id bigint, market_name text, total_cents bigint, target_cents bigint,
                url text, at numeric, seen boolean
            )",
        part: "
            'alerts', (
                SELECT coalesce(jsonb_agg(to_jsonb(alert) || jsonb_build_object(
                    'at', (extract(epoch FROM at) * 1000)::bigint
                ) ORDER BY id), '[]')
                FROM alerts alert
            )",
    },
    Table {
        name: "loadouts",
        key: "id",
        rows: r#"
            SELECT id, name, "budgetCents", slots
            FROM jsonb_to_recordset(account -> 'loadouts') AS given (
                id bigint, name text, "budgetCents" bigint, slots jsonb
            )"#,
        part: "
            'loadouts', (
                SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', id, 'name', name, 'budgetCents', budget_cents, 'slots', slots
                ) ORDER BY id), '[]')
                FROM loadouts
            )",
    },
    Table {
        name: "settings",
        key: "name",
        rows: "
            SELECT key AS name, value FROM jsonb_each(nullif(account -> 'settings', 'null'))
            UNION ALL
            SELECT 'profile', account -> 'profile' WHERE account -> 'profile' <> 'null'
            UNION ALL
            SELECT 'tradeUps', account -> 'trade_ups' WHERE account -> 'trade_ups' <> '[]'
            UNION ALL
            SELECT 'looks', account -> 'looks' WHERE account -> 'looks' <> '[]'
            UNION ALL
            SELECT 'registered', account -> 'registered' WHERE account -> 'registered' <> '[]'",
        part: "
            'settings', (
                SELECT jsonb_object_agg(name, value) FROM settings 
                WHERE name NOT IN ('profile', 'tradeUps', 'looks', 'registered')
            ),
            'profile', (SELECT value FROM settings WHERE name = 'profile'),
            'trade_ups', (SELECT coalesce(max(value::text)::jsonb, '[]') FROM settings WHERE name = 'tradeUps'),
            'looks', (SELECT coalesce(max(value::text)::jsonb, '[]') FROM settings WHERE name = 'looks'),
            'registered', (SELECT coalesce(max(value::text)::jsonb, '[]') FROM settings WHERE name = 'registered')",
    },
    Table {
        name: "market_settings",
        key: "market",
        rows: "
            SELECT key AS market, enabled.value::boolean AS enabled, fees.value AS fees
            FROM jsonb_each(account -> 'enabled') AS enabled
            FULL JOIN jsonb_each(account -> 'fees') AS fees USING (key)",
        part: "
            'enabled', (
                SELECT coalesce(jsonb_object_agg(market, enabled) FILTER (WHERE enabled IS NOT NULL), '{}')
                FROM market_settings
            ),
            'fees', (
                SELECT coalesce(jsonb_object_agg(market, fees) FILTER (WHERE fees IS NOT NULL), '{}')
                FROM market_settings
            )",
    },
    Table {
        name: "steam_account",
        key: "steam_id",
        rows: r#"
            SELECT "steamId" AS steam_id, name, "avatarUrl", verified,
                to_timestamp((account #>> '{inventory,fetched_at}')::numeric / 1000),
                (account #>> '{inventory,owned,hidden_count}')::integer
            FROM jsonb_to_record(nullif(account -> 'steam', 'null')) AS given (
                "steamId" text, name text, "avatarUrl" text, verified boolean
            )
            WHERE "steamId" IS NOT NULL"#,
        part: "
            'steam', (
                SELECT jsonb_build_object(
                    'steamId', steam_id, 'name', name, 'avatarUrl', avatar_url, 'verified', verified
                )
                FROM steam_account LIMIT 1
            )",
    },
    Table {
        name: "inventory",
        key: "place",
        rows: "
            SELECT place::integer AS place, asset_id, name, image_url, quantity, marketable, tradable,
                to_timestamp(tradable_after / 1000), float_value, paint_seed, stickers, charm, inspect_url,
                name_tag
            FROM jsonb_array_elements(account #> '{inventory,owned,items}') WITH ORDINALITY AS given (item, place)
            CROSS JOIN jsonb_to_record(item) AS fields (
                asset_id text, name text, image_url text, quantity integer, marketable boolean, tradable boolean,
                tradable_after numeric, float_value double precision, paint_seed integer, stickers jsonb,
                charm text, inspect_url text, name_tag text
            )",
        part: "
            'inventory', (
                SELECT jsonb_build_object(
                    'steam_id', steam_id,
                    'fetched_at', (extract(epoch FROM inventory_at) * 1000)::bigint,
                    'owned', jsonb_build_object(
                        'hidden_count', inventory_hidden,
                        'items', (
                            SELECT coalesce(jsonb_agg(to_jsonb(item) || jsonb_build_object(
                                'tradable_after', (extract(epoch FROM tradable_after) * 1000)::bigint
                            ) ORDER BY place), '[]')
                            FROM inventory item
                        )
                    )
                )
                FROM steam_account WHERE inventory_at IS NOT NULL LIMIT 1
            )",
    },
    Table {
        name: "purchases",
        key: "id",
        rows: "
            SELECT id, name, float_value, paint_seed, quantity, price_cents,
                to_timestamp(bought_at / 1000), sold_cents, to_timestamp(sold_at / 1000)
            FROM jsonb_to_recordset(account -> 'purchases') AS given (
                id bigint, name text, float_value double precision, paint_seed integer, quantity integer,
                price_cents bigint, bought_at numeric, sold_cents bigint, sold_at numeric
            )",
        part: "
            'purchases', (
                SELECT coalesce(jsonb_agg(to_jsonb(purchase) || jsonb_build_object(
                    'bought_at', (extract(epoch FROM bought_at) * 1000)::bigint,
                    'sold_at', (extract(epoch FROM sold_at) * 1000)::bigint
                ) ORDER BY id), '[]')
                FROM purchases purchase
            )",
    },
    Table {
        name: "depot_days",
        key: "day",
        rows: r#"
            SELECT day, "waitCents", "instantCents", "movedCents", pieces, unpriced
            FROM jsonb_to_recordset(account -> 'depot_days') AS given (
                day date, "waitCents" bigint, "instantCents" bigint, "movedCents" bigint,
                pieces integer, unpriced integer
            )"#,
        part: "
            'depot_days', (
                SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'day', day, 'waitCents', wait_cents, 'instantCents', instant_cents,
                    'movedCents', moved_cents, 'pieces', pieces, 'unpriced', unpriced
                ) ORDER BY day), '[]')
                FROM depot_days
            )",
    },
    Table {
        name: "notices",
        key: "key",
        rows: "
            SELECT key, kind, title, text, name, to_timestamp(at / 1000), seen
            FROM jsonb_to_recordset(account -> 'notices') AS given (
                key text, kind text, title text, text text, name text, at numeric, seen boolean
            )",
        part: "
            'notices', (
                SELECT coalesce(jsonb_agg(to_jsonb(notice) || jsonb_build_object(
                    'at', (extract(epoch FROM at) * 1000)::bigint
                ) ORDER BY at, key), '[]')
                FROM notices notice
            )",
    },
];

pub async fn read(client: &Client, account: &str) -> Result<String, Error> {
    let own = TABLES.map(|Table { name, .. }| {
        format!("{name} AS (SELECT * FROM skinwatch.{name} WHERE account = $1)")
    });
    let parts = TABLES.map(|table| table.part).join(",");
    let whole = format!(
        "WITH {} SELECT jsonb_build_object({parts})::text",
        own.join(",")
    );
    client.query_one(&whole, &[&account]).await?.try_get(0)
}

pub async fn write(client: &mut Client, account: &str, data: &AccountData) -> Result<(), Error> {
    let data = json!(data).to_string();
    let transaction = client.transaction().await?;
    transaction.execute(ONE_AT_A_TIME, &[&account]).await?;
    for Table {
        name, key, rows, ..
    } in &TABLES
    {
        let rows = format!(
            "SELECT found.*, $2::text AS account
             FROM (SELECT $1::text::jsonb AS account) AS whole, LATERAL ({rows}) AS found"
        );
        let changed = format!(
            "WITH new AS ({rows}) DELETE FROM skinwatch.{name} old
             WHERE old.account = $2 AND NOT EXISTS (
                 SELECT 1 FROM new
                 WHERE new.{key} = old.{key} AND ROW(new.*) IS NOT DISTINCT FROM ROW(old.*)
             )"
        );
        let missing = format!("INSERT INTO skinwatch.{name} {rows} ON CONFLICT DO NOTHING");
        transaction.execute(&changed, &[&data, &account]).await?;
        transaction.execute(&missing, &[&data, &account]).await?;
    }
    transaction.commit().await
}
