"""Widely traded Indian stocks, so common searches work instantly and without the network. Anything else is looked up on Yahoo Finance.

Symbols are the NSE trading symbols. Yahoo lists the same symbol for the BSE under ".BO".
Third column: other names people search for.
"""
from __future__ import annotations

_RAW = """
RELIANCE|Reliance Industries|ril jio
TCS|Tata Consultancy Services|
HDFCBANK|HDFC Bank|
ICICIBANK|ICICI Bank|
BHARTIARTL|Bharti Airtel|
SBIN|State Bank of India|sbi
INFY|Infosys|
HINDUNILVR|Hindustan Unilever|hul
ITC|ITC|
LT|Larsen & Toubro|l&t
BAJFINANCE|Bajaj Finance|
HCLTECH|HCL Technologies|
KOTAKBANK|Kotak Mahindra Bank|
AXISBANK|Axis Bank|
SUNPHARMA|Sun Pharmaceutical Industries|
MARUTI|Maruti Suzuki India|
M&M|Mahindra & Mahindra|mahindra and mahindra mnm
ULTRACEMCO|UltraTech Cement|
TITAN|Titan Company|
ASIANPAINT|Asian Paints|
BAJAJFINSV|Bajaj Finserv|
BAJAJ-AUTO|Bajaj Auto|
NTPC|NTPC|
POWERGRID|Power Grid Corporation of India|
ONGC|Oil and Natural Gas Corporation|
COALINDIA|Coal India|
TATASTEEL|Tata Steel|
TMPV|Tata Motors Passenger Vehicles|tatamotors
TMCV|Tata Motors (Commercial Vehicles)|tatamotors
TATAPOWER|Tata Power Company|
TATACONSUM|Tata Consumer Products|
TATAELXSI|Tata Elxsi|
TATACOMM|Tata Communications|
TATACHEM|Tata Chemicals|
TATATECH|Tata Technologies|
JSWSTEEL|JSW Steel|
JSWENERGY|JSW Energy|
HINDALCO|Hindalco Industries|
VEDL|Vedanta|
JINDALSTEL|Jindal Steel|
SAIL|Steel Authority of India|
NMDC|NMDC|
NATIONALUM|National Aluminium Company|nalco
ADANIENT|Adani Enterprises|
ADANIPORTS|Adani Ports and Special Economic Zone|
ADANIPOWER|Adani Power|
ADANIGREEN|Adani Green Energy|
ADANIENSOL|Adani Energy Solutions|
AMBUJACEM|Ambuja Cements|
ACC|ACC|
SHREECEM|Shree Cement|
GRASIM|Grasim Industries|
WIPRO|Wipro|
TECHM|Tech Mahindra|
LTM|LTM (LTIMindtree)|ltim
PERSISTENT|Persistent Systems|
COFORGE|Coforge|
MPHASIS|Mphasis|
OFSS|Oracle Financial Services Software|
NESTLEIND|Nestle India|
BRITANNIA|Britannia Industries|
DABUR|Dabur India|
MARICO|Marico|
GODREJCP|Godrej Consumer Products|
COLPAL|Colgate-Palmolive (India)|
VBL|Varun Beverages|
UNITDSPR|United Spirits|
DMART|Avenue Supermarts|d-mart
TRENT|Trent|zudio westside
ETERNAL|Eternal (Zomato)|zomato blinkit
SWIGGY|Swiggy|
NYKAA|FSN E-Commerce Ventures (Nykaa)|
PAYTM|One 97 Communications (Paytm)|
POLICYBZR|PB Fintech (Policybazaar)|
NAUKRI|Info Edge (India)|
JIOFIN|Jio Financial Services|
SHRIRAMFIN|Shriram Finance|
CHOLAFIN|Cholamandalam Investment and Finance|
MUTHOOTFIN|Muthoot Finance|
SBILIFE|SBI Life Insurance|
HDFCLIFE|HDFC Life Insurance|
ICICIPRULI|ICICI Prudential Life Insurance|
ICICIGI|ICICI Lombard General Insurance|
LICI|Life Insurance Corporation of India|lic
SBICARD|SBI Cards and Payment Services|
HDFCAMC|HDFC Asset Management|
BSE|BSE|bombay stock exchange
MCX|Multi Commodity Exchange of India|
CDSL|Central Depository Services (India)|
INDUSINDBK|IndusInd Bank|
BANKBARODA|Bank of Baroda|bob
PNB|Punjab National Bank|
CANBK|Canara Bank|
UNIONBANK|Union Bank of India|
IDFCFIRSTB|IDFC First Bank|
FEDERALBNK|Federal Bank|
YESBANK|Yes Bank|
AUBANK|AU Small Finance Bank|
PFC|Power Finance Corporation|
RECLTD|REC|rural electrification
IRFC|Indian Railway Finance Corporation|
IRCTC|Indian Railway Catering and Tourism Corporation|
RVNL|Rail Vikas Nigam|
CONCOR|Container Corporation of India|
IREDA|Indian Renewable Energy Development Agency|
HAL|Hindustan Aeronautics|
BEL|Bharat Electronics|
BHEL|Bharat Heavy Electricals|
BDL|Bharat Dynamics|
MAZDOCK|Mazagon Dock Shipbuilders|
COCHINSHIP|Cochin Shipyard|
IOC|Indian Oil Corporation|
BPCL|Bharat Petroleum Corporation|
HINDPETRO|Hindustan Petroleum Corporation|hpcl
GAIL|GAIL (India)|
PETRONET|Petronet LNG|
IGL|Indraprastha Gas|
NHPC|NHPC|
SUZLON|Suzlon Energy|
CIPLA|Cipla|
DRREDDY|Dr. Reddy's Laboratories|dr reddys
DIVISLAB|Divi's Laboratories|divis
LUPIN|Lupin|
AUROPHARMA|Aurobindo Pharma|
TORNTPHARM|Torrent Pharmaceuticals|
ZYDUSLIFE|Zydus Lifesciences|
BIOCON|Biocon|
APOLLOHOSP|Apollo Hospitals Enterprise|
MAXHEALTH|Max Healthcare Institute|
FORTIS|Fortis Healthcare|
EICHERMOT|Eicher Motors|royal enfield
HEROMOTOCO|Hero MotoCorp|
TVSMOTOR|TVS Motor Company|
ASHOKLEY|Ashok Leyland|
BOSCHLTD|Bosch|
MOTHERSON|Samvardhana Motherson International|
BHARATFORG|Bharat Forge|
MRF|MRF|
APOLLOTYRE|Apollo Tyres|
EXIDEIND|Exide Industries|
OLAELEC|Ola Electric Mobility|
SIEMENS|Siemens|
ABB|ABB India|
HAVELLS|Havells India|
POLYCAB|Polycab India|
VOLTAS|Voltas|
DIXON|Dixon Technologies (India)|
CUMMINSIND|Cummins India|
CGPOWER|CG Power and Industrial Solutions|
PIDILITIND|Pidilite Industries|fevicol
BERGEPAINT|Berger Paints India|
SRF|SRF|
UPL|UPL|
PIIND|PI Industries|
DLF|DLF|
LODHA|Lodha Developers|macrotech
GODREJPROP|Godrej Properties|
OBEROIRLTY|Oberoi Realty|
INDIGO|InterGlobe Aviation (IndiGo)|
INDHOTEL|Indian Hotels Company|taj
JUBLFOOD|Jubilant FoodWorks|dominos
PAGEIND|Page Industries|jockey
KALYANKJIL|Kalyan Jewellers India|
IDEA|Vodafone Idea|vi
INDUSTOWER|Indus Towers|
ZEEL|Zee Entertainment Enterprises|
"""
NSE_ONLY = {"BSE", "CDSL"}  # exchange operators are not listed on the BSE itself
STOCKS = [tuple(line.split("|")) for line in _RAW.strip().splitlines()]


def _plain(text: str) -> str:
    return "".join(c for c in text.lower().replace("&", " and ") if c.isalnum() or c == " ")


def _compact(text: str) -> str:
    return _plain(text).replace(" ", "")


def find(query: str, limit: int = 10) -> list[tuple[str, str]]:
    """(symbol, name) of matching stocks, best first: exact symbol, then symbol prefix, name prefix, word prefix, anywhere."""
    q, words = _compact(query), _plain(query).split()
    if not q:
        return []
    scored = []
    for order, (symbol, name, aliases) in enumerate(STOCKS):
        s, n, tokens = _compact(symbol), _compact(name), _plain(f"{name} {aliases}").split()
        if q == s or query.strip().lower() in aliases.split():
            rank = 0
        elif s.startswith(q):
            rank = 1
        elif n.startswith(q):
            rank = 2
        elif all(any(t.startswith(w) for t in tokens) for w in words):
            rank = 3
        elif len(q) >= 3 and (q in s or q in n):
            rank = 4
        else:
            continue
        scored.append((rank, order, symbol, name))
    return [(symbol, name) for _, _, symbol, name in sorted(scored)[:limit]]
