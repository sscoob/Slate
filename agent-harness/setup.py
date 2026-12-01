from setuptools import find_namespace_packages, setup

setup(
    name="cli-anything-slate",
    version="1.0.0",
    description="CLI-Anything agent harness for Slate desktop digital whiteboard",
    packages=find_namespace_packages(include=["cli_anything.*"]),
    include_package_data=True,
    package_data={"cli_anything.slate": ["skills/*.md"]},
    python_requires=">=3.10",
    install_requires=[
        "click>=8.0",
        "prompt-toolkit>=3.0",
        "pillow>=10.0",
    ],
    entry_points={
        "console_scripts": [
            "cli-anything-slate=cli_anything.slate.slate_cli:main",
        ],
    },
)
