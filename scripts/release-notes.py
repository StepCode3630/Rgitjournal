import argparse
import html
import re
import subprocess


def git(*args):
    return subprocess.check_output(["git", *args], encoding="utf-8", errors="replace")


def version(tag):
    match = re.fullmatch(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", tag)
    return tuple(map(int, match.groups())) if match else None


def previous_tag(target, current_version):
    candidates = []
    for tag in git("tag", "--merged", target, "--list", "v*").splitlines():
        tag_version = version(tag)
        if tag_version is not None and tag_version < current_version:
            candidates.append((tag_version, tag))
    return max(candidates)[1] if candidates else None


def markdown_subject(subject):
    escaped = re.sub(r"([\\`*_\[\]()~#])", r"\\\1", subject)
    return html.escape(escaped, quote=False).replace("@", "&#64;")


def main():
    parser = argparse.ArgumentParser(
        description="Génère les notes GitHub avec les commits inclus dans un tag de version."
    )
    parser.add_argument("tag", metavar="vX.Y.Z")
    parser.add_argument("repository_url", help="URL web du dépôt GitHub")
    args = parser.parse_args()
    current_version = version(args.tag)
    if current_version is None:
        parser.error("le tag doit être au format stable vX.Y.Z")

    repository = args.repository_url.rstrip("/")
    ref = f"refs/tags/{args.tag}"
    target = git("rev-parse", "--verify", f"{ref}^{{commit}}").strip()
    previous = previous_tag(target, current_version)
    revision = f"refs/tags/{previous}..{target}" if previous else target
    commits = git(
        "log", "--topo-order", "--no-show-signature", "--encoding=UTF-8",
        "--format=%H%x09%h%x09%s", revision, "--",
    )

    if git("cat-file", "-t", ref).strip() == "tag":
        annotation, _, signature = git(
            "for-each-ref", "--format=%(contents)%00%(contents:signature)", ref
        ).removesuffix("\n").partition("\0")
        annotation = annotation.removesuffix(signature).strip()
        if annotation:
            print(annotation, end="\n\n")

    print("## Commits inclus\n")
    for line in commits.split("\n"):
        if line:
            sha, short_sha, subject = line.split("\t", 2)
            title = markdown_subject(subject) or "(sans titre)"
            print(f"- {title} ([`{short_sha}`]({repository}/commit/{sha}))")
    if not commits:
        print("Aucun nouveau commit depuis le précédent tag stable.")
    if previous:
        print(
            f"\n[Comparer {previous} et {args.tag}]"
            f"({repository}/compare/{previous}...{args.tag})"
        )


if __name__ == "__main__":
    main()
