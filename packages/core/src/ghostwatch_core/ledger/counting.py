"""Reading one number out of a query."""

import duckdb


def count(con: duckdb.DuckDBPyConnection, sql: str) -> int:
    """The number a query like `select count(*) from ...` returns."""
    row = con.execute(sql).fetchone()
    if row is None:  # an aggregate always returns a row
        raise RuntimeError(f"No result from: {sql}")
    return row[0]
