// SPDX-License-Identifier: MIT
pragma solidity ^0.8.21;

/**
 * @title HashVault  (ACADEMIC PROTOTYPE — NOT AUDITED)
 *
 * Two independent hash chains + an owner gate:
 *   - preparePayment: owner only, gated by the PREPARE chain (p). Commits H(to,amount).
 *   - makePayment:    permissionless, gated by the MAKE chain (m). Settles the commitment.
 *
 * Why both chains:
 *   - msg.sender stops non-key attackers from preparing at all.
 *   - The p chain stops a key-holder from re-preparing once a prepare has landed,
 *     so nextToHash cannot change between prepare and make -> the make is untouchable.
 *   - The m chain stops anyone without m from settling -> a broken key can poison
 *     but never take. A key break costs a prepare race, not theft.
 */
contract HashVault {
    address public immutable owner;
    bytes32 public immutable domain;

    uint256 public generation; // 0=unarmed
    bytes32 public gatePrepare;
    bytes32 public gateMake;
    bytes32 public gateRearm;
    uint256 public prepIdx;
    uint256 public makeIdx;
    uint256 public rearmIdx;
    uint256 public prepMax;
    uint256 public makeMax;
    uint256 public rearmMax;

    bytes32 public nextPayloadHash;
    bool public committed;

    event Armed(uint256 indexed generation, bytes32 gp, bytes32 gm, bytes32 gr, uint256 pMax, uint256 mMax, uint256 rMax);
    event Rearmed(uint256 indexed generation, bytes32 gp, bytes32 gm, bytes32 gr, uint256 pMax, uint256 mMax);
    event Prepared(uint256 indexed idx, bytes32 payloadHash);
    event Made(uint256 indexed idx, address indexed to, uint256 amount);
    event Funded(address indexed from, uint256 amount);

    error NotOwner();
    error AlreadyArmed();
    error NotArmed();
    error NoPending();
    error BadHash();
    error BadPayload();
    error ChainExhausted();
    error TransferFailed();
    error LastGeneration();

    constructor() {
        owner = msg.sender;
        domain = keccak256(abi.encode(block.chainid, address(this), "HashVault0"));
    }
    
    /// Use create2 with a salt and move arm to the constructor
    function arm(
        bytes32 gateP, 
        bytes32 gateM,
        bytes32 gateR,
        uint256 pMax,
        uint256 mMax,
        uint256 rMax
    ) external {
        if (msg.sender != owner) revert NotOwner();
        if (generation != 0) revert AlreadyArmed();
        generation = 1;
        gatePrepare = gateP;
        gateMake = gateM;
        gateRearm = gateR;
        prepMax = pMax;
        makeMax = mMax;
        rearmMax = rMax;
        emit Armed(1, gateP, gateM, gateR, pMax, mMax, rMax);
    }

    function preparePayment(bytes32 payloadHash, bytes32 w) external {
        if (msg.sender != owner) revert NotOwner();
        if (generation == 0 || gatePrepare == bytes32(0)) revert NotArmed();
        if (prepIdx >= prepMax) revert ChainExhausted();
        if (keccak256(abi.encode(domain, "P", generation, prepIdx, w)) != gatePrepare) revert BadHash();
        gatePrepare = w;
        unchecked { prepIdx++; }
        nextPayloadHash = payloadHash;
        committed = true;
        emit Prepared(prepIdx, nextPayloadHash);
    }

    function makePayment(address to, uint256 amount, bytes32 w) external {
        if (!committed) revert NoPending();
        if (makeIdx >= makeMax) revert ChainExhausted();
        if (keccak256(abi.encode(to, amount)) != nextPayloadHash) revert BadPayload();
        if (rearmIdx == rearmMax) {
            if (to == address(this)) revert LastGeneration();
            if (amount != address(this).balance) revert LastGeneration();
        }
        if (keccak256(abi.encode(domain, "M", generation, makeIdx, w)) != gateMake) revert BadHash();
        committed = false;
        gateMake = w;
        unchecked { makeIdx++; }
        emit Made(makeIdx, to, amount);
        (bool ok, ) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
    
    
    function rearm(
        bytes32 gateP, 
        bytes32 gateM,
        uint256 pMax,
        uint256 mMax,
        bytes32 w
    ) external {
        if (msg.sender != owner) revert NotOwner();
        if (generation == 0) revert NotArmed();
        if (rearmIdx >= rearmMax) revert ChainExhausted();
        if (keccak256(abi.encode(domain, "R", rearmIdx, gateP, gateM, w)) != gateRearm) revert BadHash();
        generation += 1;
        gatePrepare = gateP;
        gateMake = gateM;
        gateRearm = w;
        prepMax = pMax;
        makeMax = mMax;
        prepIdx = 0;
        makeIdx = 0;
        committed = false;
        nextPayloadHash = bytes32(0);
        unchecked { rearmIdx++; }
        emit Rearmed(generation, gateP, gateM, w, pMax, mMax);  
    }
    

    function fund() external payable { 
        if (rearmMax != 0 && rearmIdx == rearmMax) revert LastGeneration();
        emit Funded(msg.sender, msg.value); 
    }
    receive() external payable { 
        if (rearmMax != 0 && rearmIdx == rearmMax) revert LastGeneration();
        emit Funded(msg.sender, msg.value); 
    }
}
