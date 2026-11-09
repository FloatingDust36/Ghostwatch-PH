"""The bidders and components tables (A1 step 3), checked on the real ledger."""


def rows(con, table, contract_id):
    cursor = con.execute(
        f"select * from {table} where contract_id = ? order by position", [contract_id]
    )
    names = [d[0] for d in cursor.description]
    return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]


def test_one_row_per_bidder_with_empty_pcab_ids_as_missing(ledger):
    con, report = ledger
    # 24OD0295: a joint venture won with no PCAB ID ("") and one other bidder.
    listed = rows(con, "bidders", "24OD0295")
    assert [(b["position"], b["pcab_id"], b["is_winner"]) for b in listed] == [
        (1, None, True),
        (2, "16759", False),
    ]
    assert listed[0]["bidder_name"].startswith("ED1SON DEVELOPMENT & CONSTRUCTION INC.")
    assert report["bidders"] == {
        "bidders": 814_767,
        "pcab_id_share": 0.9831,  # criterion 6: at least 0.97
        "projects_without_winner": 6_287,
    }


def test_one_row_per_component_with_every_coordinate_kept(ledger):
    con, report = ledger
    # 24MC0100: twelve components, three labelled CAPIZ, Region VI though they are in Cotabato.
    listed = rows(con, "components", "24MC0100")
    assert [c["position"] for c in listed] == list(range(1, 13))
    assert listed[0]["component_id"] == "P00850110MN-CW1"
    assert (listed[0]["latitude"], listed[0]["longitude"]) == (7.2546019, 124.998024)
    assert (listed[5]["province_label"], listed[5]["region_label"]) == ("CAPIZ", "Region VI")
    assert report["components"] == {
        "components": 284_202,
        "with_coordinates": 251_683,
        "unlabelled": 17,
    }
    # Criterion 8: every coordinate exactly as the snapshot has it.
    changed = con.execute(
        """
        select count(*) from (
            select contractId, generate_subscripts(components, 1) as position,
                   unnest(components).coordinates as k from raw
        ) r join components c on c.contract_id = r.contractId and c.position = r.position
        where c.latitude is distinct from r.k.latitude or c.longitude is distinct from r.k.longitude
        """
    ).fetchone()[0]
    assert changed == 0


def test_projects_with_no_bidders_or_components_have_no_rows(ledger):
    con, _ = ledger
    assert con.execute(
        "select len(bidders), len(components) from raw where contractId = '25P00040'"
    ).fetchone() == (0, 0)
    assert rows(con, "bidders", "25P00040") == []
    assert rows(con, "components", "25P00040") == []


def test_every_bidder_and_component_belongs_to_a_project(ledger):
    con, _ = ledger
    orphans = con.execute(
        "select count(*) from (select contract_id from bidders union all "
        "select contract_id from components) where contract_id not in "
        "(select contract_id from projects)"
    ).fetchone()[0]
    assert orphans == 0  # criterion 5
