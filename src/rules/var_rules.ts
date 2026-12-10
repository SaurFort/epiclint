import {
    isBinaryExpression,
    isBlock,
    isCaseClause,
    isCatchClause,
    isDefaultClause,
    isForInStatement,
    isForOfStatement,
    isForStatement,
    isIdentifier,
    isPostfixUnaryExpression,
    isPrefixUnaryExpression,
    isSourceFile,
    isVariableDeclarationList,
    isVariableStatement,
    Node,
    NodeFlags,
    SourceFile,
    SyntaxKind,
} from "typescript/unstable/ast";
import { LintIssue, NodeRule } from "../types";
import { getPosition } from "../utils/position";

interface TrackedLet {
    node: Node;
    reassigned: boolean;
}

type Scope = Map<String, TrackedLet>;

const ASIGNMENT_TOKENS: ReadonlySet<SyntaxKind> = new Set<SyntaxKind>([
    SyntaxKind.EqualsToken,
    SyntaxKind.PlusEqualsToken,
    SyntaxKind.MinusEqualsToken,
    SyntaxKind.AsteriskEqualsToken,
    SyntaxKind.SlashEqualsToken,
    SyntaxKind.PercentEqualsToken,
    SyntaxKind.BarBarEqualsToken,
    SyntaxKind.AmpersandAmpersandEqualsToken,
    SyntaxKind.QuestionQuestionEqualsToken
]);
const VAR_NODE_RULES: readonly NodeRule[] = [
    checkVar01,
    checkVar02,
    checkVar04
];

export function checkVarRules(filePath: string, sourceFile: SourceFile): LintIssue[] {
    const issues: LintIssue[] = [];

    function visit(node: Node): void {
        for (const rule of VAR_NODE_RULES) {
            const issue: LintIssue | null = rule(filePath, sourceFile, node);

            if (issue !== null)
                issues.push(issue);
        }

        node.forEachChild(visit)
    }

    visit(sourceFile);
    issues.push(...checkVar03(filePath, sourceFile));
    return issues;
}

function isScopeBoundary(node: Node): boolean {
    return (
        isSourceFile(node) ||
        isBlock(node) ||
        isForStatement(node) ||
        isForOfStatement(node) ||
        isForInStatement(node) ||
        isCaseClause(node) ||
        isDefaultClause(node) ||
        isCatchClause(node)
    );
}

function markAsReassigned(scopes: Scope[], name: string): void {
    for (let i: number = scopes.length - 1; i >= 0; i--) {
        const entry: TrackedLet | undefined = scopes[i].get(name);

        if (entry !== undefined) {
            entry.reassigned = true;
            return;
        }
    }
}

function handleWriteExpression(scopes: Scope[], node: Node): void {
    if (isBinaryExpression(node) && ASIGNMENT_TOKENS.has(node.operatorToken.kind)) {
        if (isIdentifier(node.left))
            markAsReassigned(scopes, node.left.text);
        return;
    }

    if (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) {
        const isIncrementOrDecrement: boolean =
            node.operator === SyntaxKind.PlusPlusToken ||
            node.operator === SyntaxKind.MinusMinusToken;

        if (isIncrementOrDecrement && isIdentifier(node.operand))
            markAsReassigned(scopes, node.operand.text);
    }
}

function checkVar01(filePath: string, sourceFile: SourceFile, node: Node): LintIssue | null {
    if (!isVariableDeclarationList(node))
        return null;
    if ((node.flags & NodeFlags.BlockScoped) !== 0)
        return null;
    const pos = getPosition(sourceFile, node);

    return {
        filePath,
        line: pos.line,
        column: pos.column,
        code: "VAR-01",
        severity: "error",
        message: "'var' keyword is strictly forbidden"
    };
}

function checkVar02(filePath: string, sourceFile: SourceFile, node: Node): LintIssue | null {
    if (!isVariableStatement(node) || !isSourceFile(node.parent))
        return null;
    if ((node.declarationList.flags & NodeFlags.Let) === 0)
        return null;
    const pos = getPosition(sourceFile, node);

    return {
        filePath,
        line: pos.line,
        column: pos.column,
        code: "VAR-02",
        severity: "major",
        message: "A 'let' should not be at the top-level module"
    };
}

function checkVar03(filePath: string, sourceFile: SourceFile): LintIssue[] {
    const issues: LintIssue[] = [];
    const scopes: Scope[] = [];

    function visit(node: Node): void {
        const opensScope: boolean = isScopeBoundary(node);

        if (opensScope)
            scopes.push(new Map<string, TrackedLet>());

        if (isVariableDeclarationList(node) && (node.flags & NodeFlags.Let) !== 0) {
            const currentScope: Scope = scopes[scopes.length - 1];

            for (const decl of node.declarations) {
                if (isIdentifier(decl.name))
                    currentScope.set(decl.name.text, { node: decl, reassigned: false });
            }
        }

        handleWriteExpression(scopes, node);
        node.forEachChild(visit);

        if (opensScope) {
            const finishedScope: Scope | undefined = scopes.pop();

            if (finishedScope === undefined)
                return;

            for (const [name, tracked] of finishedScope) {
                if (!tracked.reassigned) {
                    const pos = getPosition(sourceFile, tracked.node);

                    issues.push({
                        filePath,
                        line: pos.line,
                        column: pos.column,
                        code: "VAR-03",
                        severity: "minor",
                        message: `'${name}' is never reassigned; use const instead`
                    });
                }
            }
        }
    }

    visit(sourceFile);
    return issues;
}

function checkVar04(filePath: string, sourceFile: SourceFile, node: Node): LintIssue | null {
    if (!isVariableStatement(node))
        return null;
    if ((node.declarationList.flags & NodeFlags.Let) === 0)
        return null;
    if (isForOfStatement(node.parent) || isForInStatement(node.parent))
        return null;
    const pos = getPosition(sourceFile, node);

    for (const decl of node.declarationList.declarations) {
        if (decl.type !== undefined)
            return null;
    }

    return {
        filePath,
        line: pos.line,
        column: pos.column,
        code: "VAR-04",
        severity: "major",
        message: "'let' should be explicitly typed"
    };
}