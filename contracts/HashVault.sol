// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
/**
 * @title HashVault  (ACADEMIC PROTOTYPE — NOT AUDITED)
 *
 * Three independent hash chains + an owner gate:
 *   - preparePayment: owner only, gated by the PREPARE chain (p). Commits H(to,amount).
 *   - preparePaymentWithSig: gasless, gated by the PREPARE chain (p). Commits H(to,amount).
 *   - makePayment:    permissionless, gated by the MAKE chain (m). Settles the commitment.
 *   - rearm:          permissionless, gated by the REARM chain (r). Reload the chains.
 *
 * Why three chains:
 *   - msg.sender stops non-key attackers from preparing at all.
 *   - The p chain stops a key-holder from re-preparing once a prepare has landed,
 *     so nextToHash cannot change between prepare and make -> the make is untouchable.
 *   - The m chain stops anyone without m from settling -> a broken key can poison
 *     but never take. A key break costs a prepare race, not theft.
 *   - The r chain stops anyone without r from rearming -> an attacker can not
 *     change the parameters or the gate will not match, reverting the transaction.
 */
contract HashVault is EIP712 {
    address public immutable owner;
    bytes32 public immutable domain;

    uint256 public constant MIN_CHAIN_STEPS = 5;
    
    uint256 public vaultBalance;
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
    
    bytes32 private constant PREPARE_TYPEHASH = keccak256(
        "PreparePaymentWithSig(bytes32 payloadHash,bytes32 w)"
    );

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
    error ChainTooShort();
    error ChainExhausted();
    error TransferFailed();
    error LastGeneration();

    constructor() EIP712("HashVault", "1") {
        owner = msg.sender;
        domain = keccak256(abi.encode(block.chainid, address(this), "HashVault0"));
    }
    
    // move to constructor, use create2 and set owner as parameter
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
        if (pMax < MIN_CHAIN_STEPS * 3 || mMax < MIN_CHAIN_STEPS || rMax < MIN_CHAIN_STEPS) revert ChainTooShort();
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
    
    function preparePaymentWithSig(
        bytes32 payloadHash,
        bytes32 w,
        bytes calldata sig
    ) external {
        if (generation == 0 || gatePrepare == bytes32(0)) revert NotArmed();
        if (prepIdx >= prepMax) revert ChainExhausted();
        if (keccak256(abi.encode(domain, "P", generation, prepIdx, w)) != gatePrepare) revert BadHash();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(PREPARE_TYPEHASH, payloadHash, w)));
        if (!SignatureChecker.isValidSignatureNow(owner, digest, sig)) revert NotOwner();
        gatePrepare = w;
        unchecked { prepIdx++; }
        nextPayloadHash = payloadHash;
        committed = true;
        emit Prepared(prepIdx, nextPayloadHash);
    }

    function makePayment(address to, uint256 amount, bytes32 w) external {
        if (!committed) revert NoPending();
        if (makeIdx >= makeMax) revert ChainExhausted();
        if (amount > vaultBalance) revert BadPayload();
        if (keccak256(abi.encode(to, amount)) != nextPayloadHash) revert BadPayload();
        if (rearmMax != 0 && rearmIdx == rearmMax) {
            if (to == address(this)) revert LastGeneration();
            if (amount != vaultBalance) revert LastGeneration();
        }
        if (keccak256(abi.encode(domain, "M", generation, makeIdx, w)) != gateMake) revert BadHash();
        committed = false;
        gateMake = w;
        unchecked { makeIdx++; vaultBalance -= amount; }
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
        if (generation == 0) revert NotArmed();
        if (rearmIdx >= rearmMax) revert ChainExhausted();
        if (pMax < MIN_CHAIN_STEPS * 3 || mMax < MIN_CHAIN_STEPS) revert ChainTooShort();
        if (keccak256(abi.encode(domain, "R", rearmIdx, gateP, gateM, pMax, mMax, w)) != gateRearm) revert BadHash();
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
        vaultBalance += msg.value;
        emit Funded(msg.sender, msg.value); 
    }
    receive() external payable { 
        if (rearmMax != 0 && rearmIdx == rearmMax) revert LastGeneration();
        vaultBalance += msg.value;
        emit Funded(msg.sender, msg.value); 
    }
}
