// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice One collective buying a fixed inference pack, with independently funded renewal rounds.
contract CollectiveMarket {
    uint256 public immutable PRICE_TICK;
    uint256 public constant MAX_MEMBERS = 32;
    uint256 public constant MAX_QUOTES = 16;

    enum Phase {
        Unopened,
        Joining,
        Bidding,
        Settled,
        Expired
    }

    enum Review {
        Pending,
        Approved,
        Rejected
    }

    struct Round {
        Phase phase;
        uint64 deadline;
        uint32 minimumMembers;
        uint32 fundedMembers;
        uint32 settledMembers;
        uint32 strikeQuorum;
        uint32 strikeVotes;
        uint256 previousSettlement;
        uint256 totalPacks;
        uint256 escrowed;
        uint256 settledPacks;
        uint256 gross;
        uint256 fee;
        address incumbent;
        bool strikeActive;
        bytes32 winningQuote;
    }

    struct Mandate {
        address delegate;
        uint32 packs;
        uint32 maxPrice;
        uint32 maxLatencyMs;
        bool allowDataRetention;
        bool strikeVote;
        uint256 deposit;
        bytes32 acceptedQuote;
        uint32 allocatedPacks;
    }

    struct Quote {
        address supplier;
        uint32 price;
        uint32 minPacks;
        uint32 maxPacks;
        uint32 latencyMs;
        bool retainsData;
        Review review;
    }

    struct Credential {
        bytes32 personId;
        bool active;
    }

    address public immutable registrar;
    address public immutable coordinator;
    address public immutable treasurer;
    address public immutable bargainingAccount;
    uint16 public immutable feeBps;

    uint256 public latestRound;
    uint256 public latestSettlement;
    mapping(address => Credential) public credentials;
    mapping(bytes32 => address) public personWallet;
    mapping(address => bool) public suppliers;
    mapping(address => uint256) public withdrawable;

    mapping(uint256 => Round) private rounds;
    mapping(uint256 => mapping(address => Mandate)) private mandates;
    mapping(uint256 => mapping(bytes32 => Quote)) private quotes;
    mapping(uint256 => address[]) private owners;
    mapping(uint256 => bytes32[]) private quoteIds;
    mapping(uint256 => mapping(address => bool)) private listed;

    error Unauthorized();
    error InvalidTerms();
    error RoundClosed();
    error InsufficientDemand();
    error DuplicatePerson();
    error AlreadyCommitted();
    error CapacityReached();
    error IncumbentSuspended();
    error MandateMismatch();
    error QuoteUnavailable();
    error TransferFailed();

    event MemberAdmitted(address indexed owner, bytes32 indexed personId);
    event MemberStatusChanged(address indexed owner, bool active);
    event SupplierStatusChanged(address indexed supplier, bool allowed);
    event RoundOpened(uint256 indexed roundId, uint256 previousSettlement, uint64 deadline);
    event CommitmentFunded(uint256 indexed roundId, address indexed owner, uint32 packs, uint256 deposit);
    event MandateRevoked(uint256 indexed roundId, address indexed owner, uint256 refund);
    event DelegateRevoked(uint256 indexed roundId, address indexed owner);
    event BiddingOpened(uint256 indexed roundId);
    event QuoteSubmitted(uint256 indexed roundId, bytes32 indexed quoteId, address indexed supplier);
    event QuoteReviewed(uint256 indexed roundId, bytes32 indexed quoteId, bool approved);
    event QuoteAccepted(uint256 indexed roundId, bytes32 indexed quoteId, address indexed owner);
    event StrikeVoted(uint256 indexed roundId, address indexed owner, bool support, uint32 votes);
    event StrikeActivated(uint256 indexed roundId, address indexed incumbent);
    event PackAllocation(uint256 indexed roundId, address indexed owner, uint32 packs, uint256 paid, uint256 refund);
    event Settled(
        uint256 indexed roundId, bytes32 indexed quoteId, address indexed supplier, uint256 gross, uint256 fee
    );
    event RoundExpired(uint256 indexed roundId);
    event Withdrawal(address indexed owner, uint256 amount);

    constructor(
        address registrar_,
        address coordinator_,
        address treasurer_,
        address bargainingAccount_,
        uint16 feeBps_
    ) {
        if (
            registrar_ == address(0) || coordinator_ == address(0) || treasurer_ == address(0)
                || bargainingAccount_ == address(0) || coordinator_ == treasurer_ || feeBps_ > 500
        ) revert InvalidTerms();
        registrar = registrar_;
        coordinator = coordinator_;
        treasurer = treasurer_;
        bargainingAccount = bargainingAccount_;
        feeBps = feeBps_;
        // Hedera's EVM exposes payable HBAR in tinybars, even though JSON-RPC uses 18 decimals.
        PRICE_TICK = block.chainid >= 295 && block.chainid <= 297 ? 1_000_000 : 0.01 ether;
    }

    function admit(address owner, bytes32 personId) external {
        if (msg.sender != registrar) revert Unauthorized();
        if (owner == address(0) || personId == bytes32(0)) revert InvalidTerms();
        if (personWallet[personId] != address(0) || credentials[owner].personId != bytes32(0)) {
            revert DuplicatePerson();
        }
        personWallet[personId] = owner;
        credentials[owner] = Credential(personId, true);
        emit MemberAdmitted(owner, personId);
    }

    function setMemberActive(address owner, bool active) external {
        if (msg.sender != registrar || credentials[owner].personId == bytes32(0)) revert Unauthorized();
        credentials[owner].active = active;
        if (!active && mandates[latestRound][owner].deposit > 0) releaseMandate(latestRound, owner);
        emit MemberStatusChanged(owner, active);
    }

    function setSupplier(address supplier, bool allowed) external {
        if (msg.sender != coordinator) revert Unauthorized();
        if (supplier == address(0)) revert InvalidTerms();
        suppliers[supplier] = allowed;
        emit SupplierStatusChanged(supplier, allowed);
    }

    function openRound(uint64 deadline, uint32 minimumMembers) external returns (uint256 roundId) {
        if (msg.sender != coordinator) revert Unauthorized();
        Phase latestPhase = rounds[latestRound].phase;
        if (latestPhase == Phase.Joining || latestPhase == Phase.Bidding) revert RoundClosed();
        if (deadline <= block.timestamp || minimumMembers == 0 || minimumMembers > MAX_MEMBERS) {
            revert InvalidTerms();
        }
        roundId = ++latestRound;
        Round storage round = rounds[roundId];
        round.phase = Phase.Joining;
        round.deadline = deadline;
        round.minimumMembers = minimumMembers;
        round.previousSettlement = latestSettlement;
        if (latestSettlement != 0) {
            Round storage previous = rounds[latestSettlement];
            round.incumbent = quotes[latestSettlement][previous.winningQuote].supplier;
            round.strikeQuorum = previous.settledMembers / 2 + 1;
        }
        emit RoundOpened(roundId, latestSettlement, deadline);
    }

    function commit(
        uint256 roundId,
        address delegate,
        uint32 packs,
        uint32 maxPrice,
        uint32 maxLatencyMs,
        bool allowDataRetention
    ) external payable {
        Round storage round = rounds[roundId];
        requirePhase(round, Phase.Joining);
        if (!credentials[msg.sender].active) revert Unauthorized();
        if (mandates[roundId][msg.sender].deposit != 0) revert AlreadyCommitted();
        if (packs == 0 || maxPrice == 0 || maxLatencyMs == 0 || msg.value != cost(packs, maxPrice)) {
            revert InvalidTerms();
        }
        if (!listed[roundId][msg.sender]) {
            if (owners[roundId].length == MAX_MEMBERS) revert CapacityReached();
            listed[roundId][msg.sender] = true;
            owners[roundId].push(msg.sender);
        }
        mandates[roundId][msg.sender] =
            Mandate(delegate, packs, maxPrice, maxLatencyMs, allowDataRetention, false, msg.value, bytes32(0), 0);
        round.totalPacks += packs;
        round.escrowed += msg.value;
        ++round.fundedMembers;
        emit CommitmentFunded(roundId, msg.sender, packs, msg.value);
    }

    function revoke(uint256 roundId) external {
        releaseMandate(roundId, msg.sender);
    }

    function revokeDelegate(uint256 roundId) external {
        Mandate storage mandate = mandates[roundId][msg.sender];
        if (mandate.deposit == 0 || mandate.delegate == address(0)) revert Unauthorized();
        mandate.delegate = address(0);
        mandate.acceptedQuote = bytes32(0);
        emit DelegateRevoked(roundId, msg.sender);
    }

    function releaseMandate(uint256 roundId, address owner) internal {
        Round storage round = rounds[roundId];
        Mandate storage mandate = mandates[roundId][owner];
        uint256 refund = mandate.deposit;
        if (refund == 0) revert Unauthorized();
        round.totalPacks -= mandate.packs;
        round.escrowed -= refund;
        --round.fundedMembers;
        bool hadVote = mandate.strikeVote;
        delete mandates[roundId][owner];
        if (hadVote && !round.strikeActive) round.strikeVotes = countStrikeVotes(roundId);
        withdrawable[owner] += refund;
        emit MandateRevoked(roundId, owner, refund);
    }

    function beginBidding(uint256 roundId) external {
        if (msg.sender != coordinator) revert Unauthorized();
        Round storage round = rounds[roundId];
        requirePhase(round, Phase.Joining);
        if (round.fundedMembers < round.minimumMembers) revert InsufficientDemand();
        round.phase = Phase.Bidding;
        emit BiddingOpened(roundId);
    }

    function submitQuote(
        uint256 roundId,
        bytes32 revision,
        uint32 price,
        uint32 minPacks,
        uint32 maxPacks,
        uint32 latencyMs,
        bool retainsData
    ) external returns (bytes32 quoteId) {
        requirePhase(rounds[roundId], Phase.Bidding);
        if (!suppliers[msg.sender]) revert Unauthorized();
        if (price == 0 || minPacks == 0 || maxPacks < minPacks || latencyMs == 0) revert InvalidTerms();
        quoteId = keccak256(abi.encode(msg.sender, revision));
        if (quotes[roundId][quoteId].supplier != address(0)) revert QuoteUnavailable();
        if (quoteIds[roundId].length == MAX_QUOTES) revert CapacityReached();
        quotes[roundId][quoteId] = Quote(msg.sender, price, minPacks, maxPacks, latencyMs, retainsData, Review.Pending);
        quoteIds[roundId].push(quoteId);
        emit QuoteSubmitted(roundId, quoteId, msg.sender);
    }

    function reviewQuote(uint256 roundId, bytes32 quoteId, bool approved) external {
        if (msg.sender != treasurer) revert Unauthorized();
        Round storage round = rounds[roundId];
        requirePhase(round, Phase.Bidding);
        Quote storage quote = quotes[roundId][quoteId];
        if (quote.supplier == address(0)) revert QuoteUnavailable();
        if (approved && suspended(round, quote)) revert IncumbentSuspended();
        quote.review = approved ? Review.Approved : Review.Rejected;
        emit QuoteReviewed(roundId, quoteId, approved);
    }

    function acceptQuote(uint256 roundId, bytes32 quoteId, address owner) external {
        Round storage round = rounds[roundId];
        requirePhase(round, Phase.Bidding);
        Mandate storage mandate = mandates[roundId][owner];
        if (msg.sender != owner && msg.sender != mandate.delegate) revert Unauthorized();
        if (!credentials[owner].active || mandate.deposit == 0) revert Unauthorized();
        Quote storage quote = quotes[roundId][quoteId];
        requireAvailable(round, quote);
        if (
            quote.price > mandate.maxPrice || quote.latencyMs > mandate.maxLatencyMs
                || (quote.retainsData && !mandate.allowDataRetention)
        ) revert MandateMismatch();
        mandate.acceptedQuote = quoteId;
        emit QuoteAccepted(roundId, quoteId, owner);
    }

    function voteStrike(uint256 roundId, bool support) external {
        Round storage round = rounds[roundId];
        requirePhase(round, Phase.Bidding);
        if (
            round.previousSettlement == 0 || round.strikeActive || !credentials[msg.sender].active
                || mandates[roundId][msg.sender].deposit == 0
                || mandates[round.previousSettlement][msg.sender].allocatedPacks == 0
        ) revert Unauthorized();
        mandates[roundId][msg.sender].strikeVote = support;
        round.strikeVotes = countStrikeVotes(roundId);
        emit StrikeVoted(roundId, msg.sender, support, round.strikeVotes);
        if (round.strikeVotes >= round.strikeQuorum) {
            round.strikeActive = true;
            emit StrikeActivated(roundId, round.incumbent);
        }
    }

    function settle(uint256 roundId, bytes32 quoteId) external {
        Round storage round = rounds[roundId];
        requirePhase(round, Phase.Bidding);
        Quote storage quote = quotes[roundId][quoteId];
        requireAvailable(round, quote);
        address[] storage participants = owners[roundId];
        for (uint256 i; i < participants.length; ++i) {
            address owner = participants[i];
            Mandate storage mandate = mandates[roundId][owner];
            if (mandate.deposit == 0) continue;
            if (mandate.acceptedQuote == quoteId && credentials[owner].active) {
                mandate.allocatedPacks = mandate.packs;
                ++round.settledMembers;
                round.settledPacks += mandate.packs;
            }
            uint256 paid = cost(mandate.allocatedPacks, quote.price);
            uint256 refund = mandate.deposit - paid;
            mandate.deposit = 0;
            withdrawable[owner] += refund;
            emit PackAllocation(roundId, owner, mandate.allocatedPacks, paid, refund);
        }
        if (
            round.settledMembers < round.minimumMembers || round.settledPacks < quote.minPacks
                || round.settledPacks > quote.maxPacks
        ) revert InsufficientDemand();
        round.phase = Phase.Settled;
        round.winningQuote = quoteId;
        round.gross = cost(round.settledPacks, quote.price);
        round.fee = round.gross * feeBps / 10_000;
        round.escrowed = 0;
        latestSettlement = roundId;
        withdrawable[quote.supplier] += round.gross - round.fee;
        withdrawable[bargainingAccount] += round.fee;
        emit Settled(roundId, quoteId, quote.supplier, round.gross, round.fee);
    }

    function expire(uint256 roundId) external {
        Round storage round = rounds[roundId];
        if ((round.phase != Phase.Joining && round.phase != Phase.Bidding) || block.timestamp < round.deadline) {
            revert RoundClosed();
        }
        round.phase = Phase.Expired;
        address[] storage participants = owners[roundId];
        for (uint256 i; i < participants.length; ++i) {
            address owner = participants[i];
            Mandate storage mandate = mandates[roundId][owner];
            withdrawable[owner] += mandate.deposit;
            mandate.deposit = 0;
        }
        round.escrowed = 0;
        emit RoundExpired(roundId);
    }

    function withdraw() external {
        uint256 amount = withdrawable[msg.sender];
        if (amount == 0) revert InvalidTerms();
        withdrawable[msg.sender] = 0;
        (bool success,) = msg.sender.call{value: amount}("");
        if (!success) revert TransferFailed();
        emit Withdrawal(msg.sender, amount);
    }

    function getRound(uint256 roundId) external view returns (Round memory) {
        return rounds[roundId];
    }

    function getMandate(uint256 roundId, address owner) external view returns (Mandate memory) {
        return mandates[roundId][owner];
    }

    function getQuote(uint256 roundId, bytes32 quoteId) external view returns (Quote memory) {
        return quotes[roundId][quoteId];
    }

    function roundOwners(uint256 roundId) external view returns (address[] memory) {
        return owners[roundId];
    }

    function roundQuotes(uint256 roundId) external view returns (bytes32[] memory) {
        return quoteIds[roundId];
    }

    function cost(uint256 packs, uint32 price) internal view returns (uint256) {
        return packs * price * PRICE_TICK;
    }

    function requirePhase(Round storage round, Phase phase) internal view {
        if (round.phase != phase || block.timestamp >= round.deadline) revert RoundClosed();
    }

    function suspended(Round storage round, Quote storage quote) internal view returns (bool) {
        return round.strikeActive && quote.supplier == round.incumbent;
    }

    function requireAvailable(Round storage round, Quote storage quote) internal view {
        if (suspended(round, quote)) revert IncumbentSuspended();
        if (quote.review != Review.Approved || !suppliers[quote.supplier]) revert QuoteUnavailable();
    }

    function countStrikeVotes(uint256 roundId) internal view returns (uint32 votes) {
        address[] storage participants = owners[roundId];
        for (uint256 i; i < participants.length; ++i) {
            address owner = participants[i];
            if (credentials[owner].active && mandates[roundId][owner].strikeVote) ++votes;
        }
    }
}
