import json
import os

INPUT_FILE = "data/processed/dataset.jsonl"
OUTPUT_FILE = "data/processed/dataset_clean.jsonl"

def fix_jsonl():
    print(f"Cleaning {INPUT_FILE}...")
    valid_count = 0
    dropped_count = 0
    
    if not os.path.exists(INPUT_FILE):
        print("File not found.")
        return

    with open(INPUT_FILE, 'r', encoding='utf-8') as infile, \
         open(OUTPUT_FILE, 'w', encoding='utf-8') as outfile:
        
        for i, line in enumerate(infile):
            line = line.strip()
            if not line:
                continue
            
            try:
                data = json.loads(line)
                # content = data.get('hydrated_content', '')
                # Optional: Truncate here if needed, but rely on content_loader for now
                outfile.write(json.dumps(data, ensure_ascii=False) + '\n')
                valid_count += 1
            except json.JSONDecodeError as e:
                print(f"Skipping line {i+1}: JSON Decode Error - {e}")
                dropped_count += 1
            except Exception as e:
                print(f"Skipping line {i+1}: Unknown Error - {e}")
                dropped_count += 1
                
    print(f"Finished. Valid: {valid_count}, Dropped: {dropped_count}")
    
    # Replace original
    os.replace(OUTPUT_FILE, INPUT_FILE)
    print("Replaced original file with cleaned version.")

if __name__ == "__main__":
    fix_jsonl()
